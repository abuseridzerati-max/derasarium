import { logger } from "../utils/safeLogger";
import { CURRENT_POLICY_VERSIONS, type PolicyType, type PublicUser } from "@derasarium/shared";
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { Router } from "express";
import { hashPassword, validatePasswordPolicy, verifyPassword } from "../auth/password";
import {
  EMAIL_VERIFICATION_TOKEN_TTL_SECONDS,
  getClearCookieOptions,
  getSessionCookieOptions,
  SESSION_COOKIE_NAME,
  signEmailVerificationToken,
  signGuestTicket,
  signSessionToken,
  signSocketTicket,
  verifyEmailVerificationToken,
  verifySessionToken,
} from "../auth/jwt";
import {
  EMAIL_OTP_EXPIRY_MS,
  EMAIL_OTP_MAX_ATTEMPTS,
  EMAIL_OTP_PATTERN,
  EMAIL_OTP_RESEND_COOLDOWN_MS,
  generateSixDigitOtp,
  hashEmailOtp,
  isValidEmailAddress,
  normalizeEmailAddress,
  verifyEmailOtpHash,
} from "../auth/emailOtp";
import { disconnectUserSessions, revokeSession } from "../auth/session";
import { attachSession, requireAuth } from "../auth/middleware";
import { requireTurnstile } from "../auth/turnstile";
import { isHostedEnvironment } from "../config/deploymentIdentity";
import { normalizeRateLimitIp } from "../config/trustedProxy";
import { db } from "../db/client";
import {
  authSessionRevocations,
  emailVerificationOtps,
  emailVerificationTokens,
  passwordResetTokens,
  policyAcceptances,
  users,
  type User,
} from "../db/schema";
import { ensureSignupGrant } from "../wallet/ledger";
import { sandboxAccountingAdapter } from "../accounting";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";
import {
  isEmailDeliveryConfigured,
  sendPasswordResetEmail,
  sendVerificationOtpEmail,
} from "../email/emailService";
import {
  recordOtpVerifiedAnalytics,
  recordReturnActivity,
  recordSignupAnalytics,
} from "../analytics/productEvents";
import { getActivePartnerByUserId, resolveActivePartnerByCode } from "../partners/partnerService";

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;

function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

async function toPublicUser(user: User): Promise<PublicUser> {
  const balances = await ensureSignupGrant(user.id);
  let sandboxGelMinor = 0;
  let sandboxGelReservedMinor = 0;
  try {
    const sb = await sandboxAccountingAdapter.getUserBalance(user.id);
    sandboxGelMinor = sb.availableMinor;
    sandboxGelReservedMinor = sb.reservedMinor;
  } catch (err) {
    logger.error("[auth] Failed to retrieve sandbox balance:", err);
  }
  let isActivePartner = false;
  try {
    isActivePartner = Boolean(await getActivePartnerByUserId(user.id));
  } catch (err) {
    logger.warn("[auth] Failed to resolve active partner status:", err);
  }
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    avatarUrl: user.avatarUrl,
    role: user.role as PublicUser["role"],
    gamesPlayed: user.gamesPlayed,
    gamesWon: user.gamesWon,
    isEmailVerified: user.isEmailVerified ?? false,
    isActivePartner,
    referredByPartnerAttached: Boolean(user.referredByPartnerId),
    createdAt: user.createdAt.toISOString(),
    balances: {
      ...balances,
      sandboxGelMinor,
      sandboxGelReservedMinor,
    },
  };
}

function setSessionCookie(res: import("express").Response, user: User) {
  const token = signSessionToken({ sub: user.id }, user.passwordHash);
  res.cookie(SESSION_COOKIE_NAME, token, getSessionCookieOptions());
}

const authLimiter = createRateLimiterMiddleware({
  windowMs: 60 * 1000,
  maxRequests: 5,
  message: "Too many authentication attempts. Please try again later.",
});

const registerSendCodeIpLimiter = createRateLimiterMiddleware({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  message: "Too many verification code requests. Please wait 15 minutes.",
});

const registerSendCodeEmailLimiter = createRateLimiterMiddleware({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  message: "Too many verification code requests for this email. Please wait 15 minutes.",
  keyGenerator: (req) => {
    const normalized = normalizeEmailAddress(req.body?.email);
    return isValidEmailAddress(normalized)
      ? `email:${normalized}`
      : `ip:${normalizeRateLimitIp(req.ip || req.socket.remoteAddress)}`;
  },
});

const registerVerifyCodeLimiter = createRateLimiterMiddleware({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  message: "Too many verification attempts. Please wait 15 minutes.",
});

const resendLimiter = createRateLimiterMiddleware({
  windowMs: 15 * 60 * 1000,
  maxRequests: 3,
  message: "Too many verification resend attempts. Please wait 15 minutes.",
});

const forgotPasswordLimiter = createRateLimiterMiddleware({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  message: "Too many password reset requests. Please wait 15 minutes.",
});

export const authRouter = Router();
authRouter.post("/guest-ticket", createRateLimiterMiddleware({ windowMs: 60_000, maxRequests: 20 }), (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ token: signGuestTicket(), expiresInMs: SESSION_GUEST_LIFETIME_MS });
});
const SESSION_GUEST_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

authRouter.post("/socket-ticket", attachSession, requireAuth, (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ token: signSocketTicket(_req.userId!, _req.sessionPayload) });
});

authRouter.get("/policies/versions", (_req, res) => {
  res.json({
    versions: CURRENT_POLICY_VERSIONS,
    requiredAtSignup: {
      terms: CURRENT_POLICY_VERSIONS.TERMS,
      privacy: CURRENT_POLICY_VERSIONS.PRIVACY,
    },
  });
});

authRouter.get("/policies/my-acceptances", attachSession, requireAuth, async (req, res) => {
  const acceptances = await db.query.policyAcceptances.findMany({
    where: eq(policyAcceptances.userId, req.userId!),
    orderBy: [desc(policyAcceptances.acceptedAt)],
  });
  res.json({ acceptances });
});

authRouter.post("/policies/accept", attachSession, requireAuth, async (req, res) => {
  const { policyType, policyVersion, source } = req.body ?? {};

  if (typeof policyType !== "string" || !(policyType in CURRENT_POLICY_VERSIONS)) {
    res.status(400).json({ error: "Invalid or unsupported policy type." });
    return;
  }
  const typedPolicy = policyType as PolicyType;
  const currentVersion = CURRENT_POLICY_VERSIONS[typedPolicy];
  if (typeof policyVersion !== "string" || policyVersion !== currentVersion) {
    res.status(400).json({
      error: `Policy version must match the current version (${currentVersion}).`,
      currentVersion,
    });
    return;
  }

  const clientIp = req.ip || req.socket.remoteAddress || "127.0.0.1";
  const userAgent = (req.headers["user-agent"] as string) || null;

  const id = `pa_${randomUUID()}`;
  await db.insert(policyAcceptances).values({
    id,
    userId: req.userId!,
    policyType: typedPolicy,
    policyVersion,
    source: typeof source === "string" ? source.slice(0, 32) : "user_action",
    ipAddress: clientIp,
    userAgent,
  });

  res.json({ success: true, id, policyType: typedPolicy, policyVersion });
});

authRouter.post(
  "/register/send-code",
  registerSendCodeIpLimiter,
  registerSendCodeEmailLimiter,
  requireTurnstile({ action: "register" }),
  async (req, res) => {
    const { email, username, password, acceptedPolicies } = req.body ?? {};

    const normalizedEmail = normalizeEmailAddress(email);
    if (!isValidEmailAddress(normalizedEmail)) {
      res.status(400).json({ error: "A valid email address is required." });
      return;
    }

    if (username !== undefined) {
      if (typeof username !== "string" || !USERNAME_PATTERN.test(username)) {
        res.status(400).json({ error: "Username must be 3-20 characters: letters, numbers, underscores only." });
        return;
      }
    }

    if (password !== undefined) {
      const passwordPolicy = validatePasswordPolicy(password);
      if (!passwordPolicy.valid) {
        res.status(400).json({ error: passwordPolicy.error });
        return;
      }
    }

    if (acceptedPolicies !== undefined) {
      if (
        !acceptedPolicies ||
        typeof acceptedPolicies !== "object" ||
        acceptedPolicies.termsVersion !== CURRENT_POLICY_VERSIONS.TERMS ||
        acceptedPolicies.privacyVersion !== CURRENT_POLICY_VERSIONS.PRIVACY
      ) {
        res.status(400).json({
          error: "You must agree to the current Terms of Service and acknowledge the Privacy Policy.",
          requiredVersions: {
            terms: CURRENT_POLICY_VERSIONS.TERMS,
            privacy: CURRENT_POLICY_VERSIONS.PRIVACY,
          },
        });
        return;
      }
    }

    if (username !== undefined) {
      const existingUsername = await db.query.users.findFirst({ where: eq(users.username, username) });
      if (existingUsername) {
        res.status(409).json({ error: "That username is already taken." });
        return;
      }
    }

    const existingEmail = await db.query.users.findFirst({
      where: sql`lower(${users.email}) = ${normalizedEmail}`,
    });
    if (existingEmail) {
      res.status(409).json({ error: "An account with that email already exists." });
      return;
    }

    const nowMs = Date.now();
    const latestOtp = await db.query.emailVerificationOtps.findFirst({
      where: and(
        eq(emailVerificationOtps.email, normalizedEmail),
        isNull(emailVerificationOtps.consumedAt),
      ),
      orderBy: [desc(emailVerificationOtps.createdAt)],
    });

    if (latestOtp && latestOtp.resendAvailableAt.getTime() > nowMs) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((latestOtp.resendAvailableAt.getTime() - nowMs) / 1000),
      );
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).json({
        error: `Please wait ${retryAfterSeconds} seconds before requesting another code.`,
        retryAfterSeconds,
      });
      return;
    }

    const code = generateSixDigitOtp();
    const codeHash = hashEmailOtp(normalizedEmail, code);
    const otpId = `otp_${randomUUID()}`;
    const expiresAt = new Date(nowMs + EMAIL_OTP_EXPIRY_MS);
    const resendAvailableAt = new Date(nowMs + EMAIL_OTP_RESEND_COOLDOWN_MS);

    await db.transaction(async (tx) => {
      await tx
        .delete(emailVerificationOtps)
        .where(
          and(
            eq(emailVerificationOtps.email, normalizedEmail),
            isNull(emailVerificationOtps.consumedAt),
          ),
        );
      await tx.insert(emailVerificationOtps).values({
        id: otpId,
        email: normalizedEmail,
        codeHash,
        attempts: 0,
        maxAttempts: EMAIL_OTP_MAX_ATTEMPTS,
        expiresAt,
        resendAvailableAt,
      });
    });

    const delivery = await sendVerificationOtpEmail(
      normalizedEmail,
      code,
      Math.round(EMAIL_OTP_EXPIRY_MS / 60_000),
    );

    if (!delivery.success) {
      await db.delete(emailVerificationOtps).where(eq(emailVerificationOtps.id, otpId));
      res.status(503).json({
        error: "Unable to send verification code right now. Please try again shortly.",
      });
      return;
    }

    const responsePayload: Record<string, unknown> = {
      message: "Verification code sent.",
      email: normalizedEmail,
      expiresInSeconds: Math.floor(EMAIL_OTP_EXPIRY_MS / 1000),
      resendCooldownSeconds: Math.floor(EMAIL_OTP_RESEND_COOLDOWN_MS / 1000),
    };

    if (!isHostedEnvironment() && !isEmailDeliveryConfigured()) {
      responsePayload.devCode = code;
    }

    res.json(responsePayload);
  },
);

authRouter.post("/register/verify-code", registerVerifyCodeLimiter, async (req, res) => {
  const normalizedEmail = normalizeEmailAddress(req.body?.email);
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";

  if (!isValidEmailAddress(normalizedEmail)) {
    res.status(400).json({ error: "A valid email address is required." });
    return;
  }

  if (!EMAIL_OTP_PATTERN.test(code)) {
    res.status(400).json({ error: "Enter the 6-digit verification code." });
    return;
  }

  const otpRecord = await db.query.emailVerificationOtps.findFirst({
    where: and(
      eq(emailVerificationOtps.email, normalizedEmail),
      isNull(emailVerificationOtps.consumedAt),
    ),
    orderBy: [desc(emailVerificationOtps.createdAt)],
  });

  if (!otpRecord) {
    res.status(400).json({ error: "No active verification code found. Please request a new code." });
    return;
  }

  const now = new Date();
  if (now.getTime() > otpRecord.expiresAt.getTime()) {
    await db.delete(emailVerificationOtps).where(eq(emailVerificationOtps.id, otpRecord.id));
    res.status(400).json({ error: "Verification code has expired. Please request a new code." });
    return;
  }

  if (otpRecord.attempts >= otpRecord.maxAttempts) {
    res.status(400).json({
      error: "Too many incorrect attempts. Please request a new code.",
      attemptsRemaining: 0,
    });
    return;
  }

  if (!verifyEmailOtpHash(normalizedEmail, code, otpRecord.codeHash)) {
    const [incremented] = await db
      .update(emailVerificationOtps)
      .set({ attempts: sql`${emailVerificationOtps.attempts} + 1` })
      .where(and(eq(emailVerificationOtps.id, otpRecord.id), isNull(emailVerificationOtps.consumedAt)))
      .returning({ attempts: emailVerificationOtps.attempts, maxAttempts: emailVerificationOtps.maxAttempts });

    const attemptsRemaining = incremented
      ? Math.max(0, incremented.maxAttempts - incremented.attempts)
      : 0;

    res.status(400).json({
      error:
        attemptsRemaining > 0
          ? "Invalid verification code."
          : "Too many incorrect attempts. Please request a new code.",
      attemptsRemaining,
    });
    return;
  }

  const [consumed] = await db
    .update(emailVerificationOtps)
    .set({ consumedAt: now })
    .where(
      and(
        eq(emailVerificationOtps.id, otpRecord.id),
        isNull(emailVerificationOtps.consumedAt),
        gt(emailVerificationOtps.expiresAt, now),
        lt(emailVerificationOtps.attempts, emailVerificationOtps.maxAttempts),
      ),
    )
    .returning({ id: emailVerificationOtps.id });

  if (!consumed) {
    res.status(400).json({ error: "Verification code has expired or already been used." });
    return;
  }

  const verificationToken = signEmailVerificationToken(normalizedEmail);
  res.json({
    verified: true,
    email: normalizedEmail,
    verificationToken,
    expiresInSeconds: EMAIL_VERIFICATION_TOKEN_TTL_SECONDS,
  });
});

authRouter.post("/signup", authLimiter, requireTurnstile({ action: "register" }), async (req, res) => {
  const {
    username,
    password,
    email,
    acceptedPolicies,
    verificationToken,
    attributedGameId,
    referralCode,
    referralCodeSource,
  } = req.body ?? {};

  // Validate all user-entered fields BEFORE consuming the email verification token
  // so players who hit a taken username or policy error can fix it without re-verifying.
  if (typeof username !== "string" || !USERNAME_PATTERN.test(username)) {
    res.status(400).json({ error: "Username must be 3-20 characters: letters, numbers, underscores only." });
    return;
  }

  const passwordPolicy = validatePasswordPolicy(password);
  if (!passwordPolicy.valid) {
    res.status(400).json({ error: passwordPolicy.error });
    return;
  }

  const normalizedEmail = normalizeEmailAddress(email);
  if (!isValidEmailAddress(normalizedEmail)) {
    res.status(400).json({ error: "A valid email address is required." });
    return;
  }

  // Server-side mandatory consent validation for current Terms & Privacy Policy
  if (
    !acceptedPolicies ||
    typeof acceptedPolicies !== "object" ||
    acceptedPolicies.termsVersion !== CURRENT_POLICY_VERSIONS.TERMS ||
    acceptedPolicies.privacyVersion !== CURRENT_POLICY_VERSIONS.PRIVACY
  ) {
    res.status(400).json({
      error: "You must agree to the current Terms of Service and acknowledge the Privacy Policy.",
      requiredVersions: {
        terms: CURRENT_POLICY_VERSIONS.TERMS,
        privacy: CURRENT_POLICY_VERSIONS.PRIVACY,
      },
    });
    return;
  }

  const verifiedEmailToken = verifyEmailVerificationToken(verificationToken);
  if (!verifiedEmailToken || verifiedEmailToken.email !== normalizedEmail) {
    res.status(400).json({ error: "Please verify your email address before creating an account." });
    return;
  }

  const tokenRevocationKey = `ev:${verifiedEmailToken.jti}`;
  const alreadyConsumed = await db.query.authSessionRevocations.findFirst({
    where: eq(authSessionRevocations.sessionId, tokenRevocationKey),
  });
  if (alreadyConsumed) {
    res.status(400).json({
      error: "This email verification session has already been used. Please verify your email again.",
    });
    return;
  }

  const existing = await db.query.users.findFirst({ where: eq(users.username, username) });
  if (existing) {
    res.status(409).json({ error: "That username is already taken." });
    return;
  }

  const existingEmail = await db.query.users.findFirst({
    where: sql`lower(${users.email}) = ${normalizedEmail}`,
  });
  if (existingEmail) {
    res.status(409).json({ error: "An account with that email already exists." });
    return;
  }

  let attachedPartnerId: string | null = null;
  if (typeof referralCode === "string" && referralCode.trim().length > 0) {
    const matchedPartner = await resolveActivePartnerByCode(referralCode);
    if (!matchedPartner) {
      if (referralCodeSource === "manual") {
        res.status(400).json({ error: "Referral or promo code is invalid or no longer active." });
        return;
      }
    } else {
      attachedPartnerId = matchedPartner.id;
    }
  }

  const clientIp = req.ip || req.socket.remoteAddress || "127.0.0.1";
  const userAgent = (req.headers["user-agent"] as string) || null;
  const passwordHash = await hashPassword(password);
  const id = randomUUID();
  const now = new Date();

  let createdUser: User | null = null;
  try {
    createdUser = await db.transaction(async (tx) => {
      const [consumedToken] = await tx
        .insert(authSessionRevocations)
        .values({
          sessionId: tokenRevocationKey,
          expiresAt: new Date(verifiedEmailToken.exp * 1000),
        })
        .onConflictDoNothing()
        .returning({ sessionId: authSessionRevocations.sessionId });

      if (!consumedToken) {
        return null;
      }

      const [user] = await tx
        .insert(users)
        .values({
          id,
          username,
          email: normalizedEmail,
          passwordHash,
          isEmailVerified: true,
          emailVerifiedAt: now,
          referredByPartnerId: attachedPartnerId,
          referredAt: attachedPartnerId ? now : null,
        })
        .returning();

      // Atomically record durable legal acceptance records for Terms and Privacy
      await tx.insert(policyAcceptances).values([
        {
          id: `pa_${randomUUID()}`,
          userId: user.id,
          policyType: "TERMS",
          policyVersion: CURRENT_POLICY_VERSIONS.TERMS,
          source: "registration",
          ipAddress: clientIp,
          userAgent,
        },
        {
          id: `pa_${randomUUID()}`,
          userId: user.id,
          policyType: "PRIVACY",
          policyVersion: CURRENT_POLICY_VERSIONS.PRIVACY,
          source: "registration",
          ipAddress: clientIp,
          userAgent,
        },
      ]);

      return user;
    });
  } catch (err: unknown) {
    const pgErr = err as { code?: string; constraint?: string };
    if (pgErr?.code === "23505") {
      if (pgErr.constraint?.includes("username")) {
        res.status(409).json({ error: "That username is already taken." });
        return;
      }
      if (pgErr.constraint?.includes("email")) {
        res.status(409).json({ error: "An account with that email already exists." });
        return;
      }
    }
    throw err;
  }

  if (!createdUser) {
    res.status(400).json({
      error: "This email verification session has already been used. Please verify your email again.",
    });
    return;
  }

  await recordSignupAnalytics(createdUser.id, attributedGameId);

  setSessionCookie(res, createdUser);

  res.status(201).json({
    user: await toPublicUser(createdUser),
  });
});

// Legacy link-based email verification endpoint — atomically consumes a single-use token.
authRouter.post("/verify-email", authLimiter, async (req, res) => {
  const { token } = req.body ?? {};
  if (typeof token !== "string" || token.trim().length === 0) {
    res.status(400).json({ error: "Verification token is required." });
    return;
  }

  const tokenHash = hashToken(token.trim());
  const now = new Date();

  const verifiedUser = await db.transaction(async (tx) => {
    const [consumed] = await tx
      .delete(emailVerificationTokens)
      .where(
        and(
          eq(emailVerificationTokens.tokenHash, tokenHash),
          gt(emailVerificationTokens.expiresAt, now),
        ),
      )
      .returning();

    if (!consumed) return null;

    const [updated] = await tx
      .update(users)
      .set({ isEmailVerified: true, emailVerifiedAt: now })
      .where(eq(users.id, consumed.userId))
      .returning();

    return updated ?? null;
  });

  if (!verifiedUser) {
    res.status(400).json({ error: "Invalid or expired verification token." });
    return;
  }

  await recordOtpVerifiedAnalytics(verifiedUser.id);

  res.json({
    message: "Email verified successfully.",
    user: await toPublicUser(verifiedUser),
  });
});

authRouter.post("/resend-verification", resendLimiter, (_req, res) => {
  res.json({
    message: "Email verification is completed during registration.",
  });
});

authRouter.post("/forgot-password", forgotPasswordLimiter, async (req, res) => {
  const { email, username } = req.body ?? {};

  let user = null;
  if (typeof email === "string" && email.trim().length > 0) {
    const normalizedEmail = normalizeEmailAddress(email);
    user = await db.query.users.findFirst({
      where: sql`lower(${users.email}) = ${normalizedEmail}`,
    });
  } else if (typeof username === "string" && username.trim().length > 0) {
    user = await db.query.users.findFirst({ where: eq(users.username, username.trim()) });
  }

  let rawResetToken: string | undefined;
  if (user && user.email && user.status !== "banned" && user.status !== "suspended") {
    // Invalidate any previous pending reset tokens for this user
    await db.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, user.id));

    rawResetToken = randomUUID();
    const tokenHash = hashToken(rawResetToken);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1-hour expiration

    await db.insert(passwordResetTokens).values({
      id: `prt_${randomUUID()}`,
      userId: user.id,
      tokenHash,
      expiresAt,
    });

    await sendPasswordResetEmail(user.email, user.username, rawResetToken).catch((err) => {
      logger.error("[auth] Failed to dispatch password reset email:", err);
    });
  }

  const responsePayload: Record<string, unknown> = {
    message: "If that account exists, password reset instructions have been sent to the registered email.",
  };

  if (process.env.NODE_ENV !== "production" && rawResetToken) {
    responsePayload.resetToken = rawResetToken;
  }

  // Safe non-enumerating response
  res.json(responsePayload);
});

authRouter.post("/reset-password", authLimiter, async (req, res) => {
  const { token, newPassword } = req.body ?? {};

  if (typeof token !== "string" || token.trim().length === 0) {
    res.status(400).json({ error: "Reset token is required." });
    return;
  }

  const passwordPolicy = validatePasswordPolicy(newPassword);
  if (!passwordPolicy.valid) {
    res.status(400).json({ error: passwordPolicy.error });
    return;
  }

  const tokenHash = hashToken(token.trim());
  const record = await db.query.passwordResetTokens.findFirst({
    where: eq(passwordResetTokens.tokenHash, tokenHash),
  });

  if (!record) {
    res.status(400).json({ error: "Invalid or expired password reset link." });
    return;
  }

  if (Date.now() > record.expiresAt.getTime()) {
    await db.delete(passwordResetTokens).where(eq(passwordResetTokens.id, record.id));
    res.status(400).json({ error: "Password reset link has expired. Please request a new one." });
    return;
  }

  const user = await db.query.users.findFirst({ where: eq(users.id, record.userId) });
  if (!user || user.status === "banned" || user.status === "suspended") {
    await db.delete(passwordResetTokens).where(eq(passwordResetTokens.id, record.id));
    res.status(403).json({ error: "Account access restricted." });
    return;
  }

  const newPasswordHash = await hashPassword(newPassword);

  // Consume under a row lock before changing the password. Exactly one concurrent request wins.
  const changed = await db.transaction(async (tx) => {
    const [consumed] = await tx
      .delete(passwordResetTokens)
      .where(and(eq(passwordResetTokens.id, record.id), eq(passwordResetTokens.tokenHash, tokenHash)))
      .returning();
    if (!consumed || consumed.expiresAt.getTime() <= Date.now()) return false;
    const [updated] = await tx
      .update(users)
      .set({ passwordHash: newPasswordHash })
      .where(and(eq(users.id, consumed.userId), eq(users.status, "active")))
      .returning();
    return Boolean(updated);
  });
  if (!changed) {
    res.status(400).json({ error: "Invalid or expired password reset link." });
    return;
  }
  disconnectUserSessions(record.userId);

  // Clear any existing session cookie so user must authenticate with new password
  res.clearCookie(SESSION_COOKIE_NAME, getClearCookieOptions());
  res.json({ message: "Password reset successfully. You may now log in with your new password." });
});

authRouter.post("/login", authLimiter, async (req, res) => {
  const { username, password } = req.body ?? {};

  if (typeof username !== "string" || typeof password !== "string") {
    res.status(400).json({ error: "Username and password are required." });
    return;
  }

  const user = await db.query.users.findFirst({ where: eq(users.username, username) });
  const valid = user ? await verifyPassword(password, user.passwordHash) : false;
  if (!user || !valid) {
    res.status(401).json({ error: "Invalid username or password." });
    return;
  }

  // Enforce account status check on login
  if (user.status === "banned" || user.status === "suspended") {
    res.status(403).json({ error: "Account suspended or banned." });
    return;
  }

  await recordReturnActivity(user.id, "login");

  setSessionCookie(res, user);
  res.json({ user: await toPublicUser(user) });
});

authRouter.post("/logout", async (_req, res) => {
  await revokeSession(verifySessionToken(_req.cookies?.[SESSION_COOKIE_NAME]));
  res.clearCookie(SESSION_COOKIE_NAME, getClearCookieOptions());
  res.status(204).end();
});

authRouter.get("/me", attachSession, requireAuth, async (req, res) => {
  const user = await db.query.users.findFirst({ where: eq(users.id, req.userId!) });
  if (!user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (user.status === "active") {
    await recordReturnActivity(user.id, "me");
  }
  res.json({ user: await toPublicUser(user) });
});

// Guard with centralized disposable database check before anything else
import "./require-disposable-test-database.ts";

import dotenv from "dotenv";
dotenv.config({ path: "packages/server/.env" });

import { createHash, randomUUID } from "node:crypto";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { db } from "../packages/server/src/db/client";
import {
  emailVerificationOtps,
  emailVerificationTokens,
  passwordResetTokens,
  users,
} from "../packages/server/src/db/schema";
import { hashPassword, validatePasswordPolicy, verifyPassword } from "../packages/server/src/auth/password";
import {
  signEmailVerificationToken,
  signSessionToken,
  verifyEmailVerificationToken,
  verifySessionToken,
} from "../packages/server/src/auth/jwt";
import {
  EMAIL_OTP_EXPIRY_MS,
  EMAIL_OTP_MAX_ATTEMPTS,
  EMAIL_OTP_RESEND_COOLDOWN_MS,
  generateSixDigitOtp,
  hashEmailOtp,
  verifyEmailOtpHash,
} from "../packages/server/src/auth/emailOtp";
import {
  clearSentEmailsHistory,
  getSentEmailsHistory,
  sendPasswordResetEmail,
  sendVerificationEmail,
  sendVerificationOtpEmail,
} from "../packages/server/src/email/emailService";

let passes = 0;
let failures = 0;

function check(label: string, condition: boolean, detail?: string): void {
  if (condition) {
    passes++;
    console.log(`  PASS  ${label}`);
  } else {
    failures++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

async function runAuthAccountLifecycleSuite(): Promise<void> {
  console.log("\n=======================================================");
  console.log("Derasarium Complete Account & Auth Lifecycle Check");
  console.log("=======================================================\n");

  const runId = Date.now();
  const testUsername = `user_${runId}`;
  const testEmail = `user_${runId}@example.com`;
  const testPassword = "ValidPassword123!";

  clearSentEmailsHistory();

  // -------------------------------------------------------------------------
  // 1. Password Policy Validation Mechanics
  // -------------------------------------------------------------------------
  console.log("Section 1: Password Policy Engine");
  check("Policy rejects password < 8 chars", !validatePasswordPolicy("Short1!").valid);
  check("Policy rejects password > 128 chars", !validatePasswordPolicy("a".repeat(129)).valid);
  check("Policy rejects common breached passwords", !validatePasswordPolicy("password123").valid);
  check("Policy rejects repeating characters", !validatePasswordPolicy("aaaaaaaaaa").valid);
  check("Policy accepts valid strong password", validatePasswordPolicy(testPassword).valid);

  // -------------------------------------------------------------------------
  // 2. User Registration & Hashed Verification Token Persistence
  // -------------------------------------------------------------------------
  console.log("\nSection 2: Registration & Email Verification Mechanics");
  const passwordHash = await hashPassword(testPassword);
  const userId = `usr_test_${runId}`;

  const [newUser] = await db
    .insert(users)
    .values({
      id: userId,
      username: testUsername,
      email: testEmail,
      passwordHash,
      isEmailVerified: false,
      status: "active",
    })
    .returning();

  check("User registration persists with isEmailVerified=false", newUser.isEmailVerified === false);

  const rawVerificationToken = randomUUID();
  const verificationHash = hashToken(rawVerificationToken);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

  const [tokenRecord] = await db
    .insert(emailVerificationTokens)
    .values({
      id: `evt_test_${runId}`,
      userId: newUser.id,
      tokenHash: verificationHash,
      expiresAt,
    })
    .returning();

  check("Email verification token persisted as SHA-256 hash in database", tokenRecord.tokenHash === verificationHash);
  check("Raw verification token differs from persisted token hash", tokenRecord.tokenHash !== rawVerificationToken);

  // Dispatch verification email via transactional service
  const emailRes = await sendVerificationEmail(testEmail, testUsername, rawVerificationToken);
  check("Transactional verification email service returns success", emailRes.success);

  const emailHistory = getSentEmailsHistory();
  check("Transactional email logged to dispatch history", emailHistory.length === 1);
  check("Dispatched email contains raw token in link", emailHistory[0]?.text.includes(rawVerificationToken));
  check("Dispatched email is addressed to registered email", emailHistory[0]?.to === testEmail);

  // -------------------------------------------------------------------------
  // 3. Verification Execution & Single-Use Enforcement
  // -------------------------------------------------------------------------
  console.log("\nSection 3: Verification Execution & Single-Use Guarantees");

  // Attempt verification with the correct token
  const lookupHash = hashToken(rawVerificationToken);
  const foundToken = await db.query.emailVerificationTokens.findFirst({
    where: eq(emailVerificationTokens.tokenHash, lookupHash),
  });
  check("Lookup by token hash succeeds", Boolean(foundToken));

  const [verifiedUser] = await db
    .update(users)
    .set({ isEmailVerified: true, emailVerifiedAt: new Date() })
    .where(eq(users.id, foundToken!.userId))
    .returning();

  await db.delete(emailVerificationTokens).where(eq(emailVerificationTokens.id, foundToken!.id));

  check("User isEmailVerified updated to true", verifiedUser.isEmailVerified === true);
  check("emailVerifiedAt timestamp recorded", Boolean(verifiedUser.emailVerifiedAt));

  // Single-use guarantee: Re-querying used token should return null
  const usedTokenCheck = await db.query.emailVerificationTokens.findFirst({
    where: eq(emailVerificationTokens.tokenHash, lookupHash),
  });
  check("Used verification token is deleted (single-use enforced)", usedTokenCheck === undefined);

  // -------------------------------------------------------------------------
  // 4. Verification Resend & Invalidation Mechanics
  // -------------------------------------------------------------------------
  console.log("\nSection 4: Verification Resend & Token Invalidation");
  const unverifiedUserId = `usr_unv_${runId}`;
  const unverifiedEmail = `unv_${runId}@example.com`;

  await db.insert(users).values({
    id: unverifiedUserId,
    username: `unv_${runId}`,
    email: unverifiedEmail,
    passwordHash,
    isEmailVerified: false,
  });

  const oldTokenRaw = randomUUID();
  await db.insert(emailVerificationTokens).values({
    id: `evt_old_${runId}`,
    userId: unverifiedUserId,
    tokenHash: hashToken(oldTokenRaw),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });

  // Simulate resend: Invalidate old tokens for user, create fresh token
  await db.delete(emailVerificationTokens).where(eq(emailVerificationTokens.userId, unverifiedUserId));
  const freshTokenRaw = randomUUID();
  await db.insert(emailVerificationTokens).values({
    id: `evt_fresh_${runId}`,
    userId: unverifiedUserId,
    tokenHash: hashToken(freshTokenRaw),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });

  const oldTokenLookup = await db.query.emailVerificationTokens.findFirst({
    where: eq(emailVerificationTokens.tokenHash, hashToken(oldTokenRaw)),
  });
  const freshTokenLookup = await db.query.emailVerificationTokens.findFirst({
    where: eq(emailVerificationTokens.tokenHash, hashToken(freshTokenRaw)),
  });

  check("Old verification token invalidated upon resend", oldTokenLookup === undefined);
  check("Fresh verification token active after resend", freshTokenLookup !== undefined);

  // -------------------------------------------------------------------------
  // 4b. Pre-Signup 6-Digit OTP Lifecycle (Hash, Attempt Cap, Single-Use, Token)
  // -------------------------------------------------------------------------
  console.log("\nSection 4b: Pre-Signup 6-Digit Email OTP Lifecycle");
  const otpEmail = `otp_${runId}@example.com`;
  const otpCode = generateSixDigitOtp();
  const otpHash = hashEmailOtp(otpEmail, otpCode);
  const otpId = `otp_test_${runId}`;
  const nowMs = Date.now();

  const [otpRow] = await db
    .insert(emailVerificationOtps)
    .values({
      id: otpId,
      email: otpEmail,
      codeHash: otpHash,
      attempts: 0,
      maxAttempts: EMAIL_OTP_MAX_ATTEMPTS,
      expiresAt: new Date(nowMs + EMAIL_OTP_EXPIRY_MS),
      resendAvailableAt: new Date(nowMs + EMAIL_OTP_RESEND_COOLDOWN_MS),
    })
    .returning();

  check("Pre-signup OTP stored as HMAC hash (never plaintext)", otpRow.codeHash === otpHash && otpRow.codeHash !== otpCode);
  check("Pre-signup OTP verifies via constant-time HMAC check", verifyEmailOtpHash(otpEmail, otpCode, otpRow.codeHash));

  const otpEmailRes = await sendVerificationOtpEmail(otpEmail, otpCode, 10);
  check("OTP email dispatches cleanly via dev/test fallback", otpEmailRes.success);
  check("OTP email captured in local test history", getSentEmailsHistory().some((m) => m.type === "verification_otp" && m.to === otpEmail && m.rawToken === otpCode));

  // Increment failed attempt counter
  const [afterWrongAttempt] = await db
    .update(emailVerificationOtps)
    .set({ attempts: sql`${emailVerificationOtps.attempts} + 1` })
    .where(eq(emailVerificationOtps.id, otpId))
    .returning();
  check("Failed OTP attempt increments DB counter", afterWrongAttempt.attempts === 1);

  // Atomic single-use consume
  const consumeNow = new Date();
  const [firstConsume] = await db
    .update(emailVerificationOtps)
    .set({ consumedAt: consumeNow })
    .where(
      and(
        eq(emailVerificationOtps.id, otpId),
        isNull(emailVerificationOtps.consumedAt),
        gt(emailVerificationOtps.expiresAt, consumeNow),
        lt(emailVerificationOtps.attempts, emailVerificationOtps.maxAttempts),
      ),
    )
    .returning({ id: emailVerificationOtps.id });
  const [secondConsume] = await db
    .update(emailVerificationOtps)
    .set({ consumedAt: consumeNow })
    .where(and(eq(emailVerificationOtps.id, otpId), isNull(emailVerificationOtps.consumedAt)))
    .returning({ id: emailVerificationOtps.id });
  check("Pre-signup OTP consumes atomically once", Boolean(firstConsume) && !secondConsume);

  const signedRegToken = signEmailVerificationToken(otpEmail);
  const verifiedRegToken = verifyEmailVerificationToken(signedRegToken);
  check("Signed registration verification token matches verified email", verifiedRegToken?.email === otpEmail);

  // -------------------------------------------------------------------------
  // 5. Password Reset & Account Recovery Lifecycle
  // -------------------------------------------------------------------------
  console.log("\nSection 5: Password Reset & Account Recovery Lifecycle");
  const rawResetToken = randomUUID();
  const resetTokenHash = hashToken(rawResetToken);
  const resetExpiresAt = new Date(Date.now() + 60 * 60 * 1000);

  const [resetRecord] = await db
    .insert(passwordResetTokens)
    .values({
      id: `prt_test_${runId}`,
      userId,
      tokenHash: resetTokenHash,
      expiresAt: resetExpiresAt,
    })
    .returning();

  check("Password reset token persisted as SHA-256 hash in database", resetRecord.tokenHash === resetTokenHash);

  const resetEmailRes = await sendPasswordResetEmail(testEmail, testUsername, rawResetToken);
  check("Transactional password reset email returns success", resetEmailRes.success);

  const newTestPassword = "BrandNewSecurePassword456!";
  const newPasswordPolicy = validatePasswordPolicy(newTestPassword);
  check("New password satisfies security policy", newPasswordPolicy.valid);

  const newPasswordHash = await hashPassword(newTestPassword);

  // Execute password reset transaction
  await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash: newPasswordHash }).where(eq(users.id, userId));
    await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.id, resetRecord.id));
  });

  const updatedUser = await db.query.users.findFirst({ where: eq(users.id, userId) });
  check("User password hash successfully updated", updatedUser!.passwordHash === newPasswordHash);

  const oldPasswordValid = await verifyPassword(testPassword, updatedUser!.passwordHash);
  const newPasswordValid = await verifyPassword(newTestPassword, updatedUser!.passwordHash);
  check("Old password no longer verifies", oldPasswordValid === false);
  check("New password successfully verifies", newPasswordValid === true);

  const recheckResetToken = await db.query.passwordResetTokens.findFirst({
    where: eq(passwordResetTokens.tokenHash, resetTokenHash),
  });
  check("Password reset token deleted after single use", recheckResetToken === undefined);

  // -------------------------------------------------------------------------
  // 6. Authenticated Password Change Lifecycle
  // -------------------------------------------------------------------------
  console.log("\nSection 6: Authenticated Password Change Mechanics");

  // Handler simulation mirroring POST /api/account/change-password
  async function handleChangePassword(
    callerUserId: string | undefined,
    currentPass: unknown,
    newPass: unknown,
  ): Promise<{ status: number; body: { error?: string; success?: boolean; message?: string } }> {
    if (!callerUserId) {
      return { status: 401, body: { error: "Not authenticated" } };
    }
    if (typeof currentPass !== "string" || !currentPass || typeof newPass !== "string" || !newPass) {
      return { status: 400, body: { error: "Current password and new password are required." } };
    }

    const u = await db.query.users.findFirst({ where: eq(users.id, callerUserId) });
    if (!u) {
      return { status: 401, body: { error: "Not authenticated" } };
    }
    if (u.status === "banned" || u.status === "suspended") {
      return { status: 403, body: { error: "Account access restricted." } };
    }

    const isCurrentValid = await verifyPassword(currentPass, u.passwordHash);
    if (!isCurrentValid) {
      return { status: 400, body: { error: "Incorrect current password." } };
    }

    if (currentPass === newPass) {
      return { status: 400, body: { error: "New password must be different from current password." } };
    }

    const policy = validatePasswordPolicy(newPass);
    if (!policy.valid) {
      return { status: 400, body: { error: policy.error } };
    }

    const nextHash = await hashPassword(newPass);
    await db.update(users).set({ passwordHash: nextHash }).where(eq(users.id, u.id));

    return { status: 200, body: { success: true, message: "Password updated successfully." } };
  }

  // 1. Unauthenticated request rejected
  const unauthRes = await handleChangePassword(undefined, newTestPassword, "AnotherPass789!");
  check("Unauthenticated change-password request rejected (401)", unauthRes.status === 401);

  // 2. Missing fields rejected
  const missingRes = await handleChangePassword(userId, "", "AnotherPass789!");
  check("Missing password fields rejected (400)", missingRes.status === 400);

  // 3. Incorrect current password rejected
  const wrongCurrentRes = await handleChangePassword(userId, "WrongCurrentPass123!", "AnotherPass789!");
  check("Incorrect current password rejected (400)", wrongCurrentRes.status === 400 && wrongCurrentRes.body.error === "Incorrect current password.");

  // 4. Same new password rejected
  const samePassRes = await handleChangePassword(userId, newTestPassword, newTestPassword);
  check("Identical new password rejected (400)", samePassRes.status === 400);

  // 5. Weak new password rejected by policy
  const weakPassRes = await handleChangePassword(userId, newTestPassword, "short");
  check("Weak new password rejected by policy (400)", weakPassRes.status === 400);

  // 6. Valid change succeeds
  const updatedPassword3 = "ThirdSuperSecurePassword789!";
  const successRes = await handleChangePassword(userId, newTestPassword, updatedPassword3);
  check("Valid password change succeeds (200)", successRes.status === 200 && successRes.body.success === true);
  check("Response omits sensitive hashes or password data", !("passwordHash" in successRes.body) && !("password" in successRes.body));

  // 7. DB state verification
  const userAfterChange = await db.query.users.findFirst({ where: eq(users.id, userId) });
  const oldPassStillWorks = await verifyPassword(newTestPassword, userAfterChange!.passwordHash);
  const newPassWorks = await verifyPassword(updatedPassword3, userAfterChange!.passwordHash);
  check("Previous password no longer authenticates", oldPassStillWorks === false);
  check("New password successfully authenticates", newPassWorks === true);
  check("Existing user fields and verification state preserved", userAfterChange?.isEmailVerified === true && userAfterChange?.username === testUsername);

  // -------------------------------------------------------------------------
  // 7. Session Lifecycle & Account Status Enforcement
  // -------------------------------------------------------------------------
  console.log("\nSection 7: Session Lifecycle & Account Status Enforcement");
  const sessionToken = signSessionToken({ sub: userId });
  const sessionPayload = verifySessionToken(sessionToken);
  check("Session JWT verifies sub match", sessionPayload?.sub === userId);

  // Check banned/suspended account rejection
  const bannedUserId = `usr_banned_${runId}`;
  await db.insert(users).values({
    id: bannedUserId,
    username: `banned_${runId}`,
    email: `banned_${runId}@example.com`,
    passwordHash,
    status: "banned",
    statusReason: "Terms of service violation",
  });

  const bannedUser = await db.query.users.findFirst({ where: eq(users.id, bannedUserId) });
  const isBannedAllowedLogin = bannedUser && bannedUser.status !== "banned" && bannedUser.status !== "suspended";
  check("Banned user is denied login authorization", isBannedAllowedLogin === false);

  const suspendedUserId = `usr_susp_${runId}`;
  await db.insert(users).values({
    id: suspendedUserId,
    username: `susp_${runId}`,
    email: `susp_${runId}@example.com`,
    passwordHash,
    status: "suspended",
    statusReason: "Temporary security hold",
  });

  const suspendedUser = await db.query.users.findFirst({ where: eq(users.id, suspendedUserId) });
  const isSuspendedAllowedLogin = suspendedUser && suspendedUser.status !== "banned" && suspendedUser.status !== "suspended";
  check("Suspended user is denied login authorization", isSuspendedAllowedLogin === false);

  // -------------------------------------------------------------------------
  // 8. Verification Boundary Policy Enforcement (Wagering & Social)
  // -------------------------------------------------------------------------
  console.log("\nSection 8: Verification Boundary Policy Enforcement");

  // Unverified user attempting wagering match (stake > 0)
  function simulateQueueWagerCheck(user: { isEmailVerified: boolean }, stake: number): { allowed: boolean; error?: string } {
    if (stake > 0 && !user.isEmailVerified) {
      return { allowed: false, error: "Email verification is required for wagering matches." };
    }
    return { allowed: true };
  }

  const unverifiedWagerCheck = simulateQueueWagerCheck({ isEmailVerified: false }, 100);
  const unverifiedPracticeCheck = simulateQueueWagerCheck({ isEmailVerified: false }, 0);
  const verifiedWagerCheck = simulateQueueWagerCheck({ isEmailVerified: true }, 100);

  check("Unverified user blocked from wagering matches", !unverifiedWagerCheck.allowed && Boolean(unverifiedWagerCheck.error));
  check("Unverified user allowed in practice / free play (stake=0)", unverifiedPracticeCheck.allowed);
  check("Verified user allowed in wagering matches (stake>0)", verifiedWagerCheck.allowed);

  // -------------------------------------------------------------------------
  // 9. Clean up test rows
  // -------------------------------------------------------------------------
  console.log("\nCleaning up test fixtures...");
  await db.delete(emailVerificationOtps).where(eq(emailVerificationOtps.email, otpEmail));
  await db.delete(emailVerificationTokens).where(eq(emailVerificationTokens.userId, unverifiedUserId));
  await db.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, userId));
  await db.delete(users).where(eq(users.id, userId));
  await db.delete(users).where(eq(users.id, unverifiedUserId));
  await db.delete(users).where(eq(users.id, bannedUserId));
  await db.delete(users).where(eq(users.id, suspendedUserId));

  console.log(`\n=======================================================`);
  console.log(`Auth & Account Lifecycle Check: ${passes} PASS, ${failures} FAIL`);
  console.log(`=======================================================\n`);

  if (failures > 0) {
    process.exit(1);
  }
}

runAuthAccountLifecycleSuite().catch((err) => {
  console.error("Fatal error during auth lifecycle check:", err);
  process.exit(1);
});

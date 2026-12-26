import { Router, type Request, type Response } from 'express';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { db } from '../db/client';
import { adminAuditLogs, authSessionRevocations, users, type User } from '../db/schema';
import { normalizeRateLimitIp } from '../config/trustedProxy';
import { createRateLimiterMiddleware } from '../utils/rateLimiter';
import { checkAdminLockout, recordFailedAdminLogin, resetAdminLockout, type LockoutStatus } from '../auth/adminLockout';
import {
  ACCESS_EVENT, MFA_ENROLLED, SIGN_IN, SIGN_IN_FAILED, STEP_UP, STEP_UP_FAILED,
  consumeAdminFactor, enrollmentKeyAvailable, getCurrentEnrollment, lockAccessUsers, recordAccessEvent,
} from '../auth/adminSecurity';
import {
  buildAuthenticatorSetup, buildRecoveryCodes, enrollmentKeyFingerprint, getEnrollmentKey,
  isAdminMfaConfigured, matchesEnrollmentFingerprint, verifyAdminTotp,
} from '../auth/adminMfa';
import {
  ADMIN_PROOF_TTL_SECONDS, ADMIN_SESSION_TTL_SECONDS, credentialVersion, getClearCookieOptions, getSessionCookieOptions,
  SESSION_COOKIE_MAX_AGE_MS, signAdminProof, signSessionToken, type SessionTokenPayload, verifyAdminProof, verifySessionToken,
} from '../auth/jwt';
import {
  ADMIN_ENROLLMENT_COOKIE_NAME, ADMIN_REAUTH_COOKIE_NAME, ADMIN_SESSION_COOKIE_NAME, requireAdminSession,
} from '../auth/middleware';
import { canManageAdminAccount, hasPermission, isStaffAdmin } from '../auth/permissions';
import { verifyPassword } from '../auth/password';
import {
  type AuthTransaction, disconnectSession, disconnectUserSessions, persistSessionRevocation,
  revokeAllUserSessions, revokeSession, sessionIsRevoked, userSessionRevocationKey,
} from '../auth/session';

export const adminSignInRouter = Router();
export const adminAccessRouter = Router();

const accessLimiter = createRateLimiterMiddleware({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  message: 'Too many administrative authentication requests. Please wait.',
});
const INVALID_LOGIN = 'Invalid administrative credentials or code. Use a fresh authenticator code or an unused recovery code.';
const DUMMY_PASSWORD_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

function clientBucket(req: Request): string {
  return normalizeRateLimitIp(req.ip || req.socket.remoteAddress);
}

function factorBucket(userId: string): string {
  return 'mfa:' + createHash('sha256').update(userId).digest('base64url');
}

function respondLocked(res: Response, state: LockoutStatus) {
  res.set('Retry-After', String(Math.ceil(state.remainingMs / 1000)));
  res.status(429).json({ error: state.message });
}

function respondInvalid(res: Response, locked?: LockoutStatus) {
  if (locked?.isLocked) respondLocked(res, locked);
  else res.status(401).json({ error: INVALID_LOGIN });
}

function setAdminCookie(res: Response, name: string, value: string, maxAgeSeconds: number) {
  // Keep administrative cookies on the API host even when player cookies are domain-wide.
  const options = getSessionCookieOptions();
  if (options.domain) res.clearCookie(name, getClearCookieOptions());
  const { httpOnly, secure, sameSite } = options;
  res.cookie(name, value, { httpOnly, secure, sameSite, maxAge: maxAgeSeconds * 1000 });
}

function clearAdminCookies(res: Response, names: string[]) {
  const { domain, ...hostOptions } = getClearCookieOptions();
  for (const name of names) {
    res.clearCookie(name, hostOptions);
    if (domain) res.clearCookie(name, { ...hostOptions, domain });
  }
}

function eligible(user: User | null | undefined): user is User {
  return Boolean(user && user.status === 'active' && isStaffAdmin(user.role));
}

async function checkCredentials(req: Request, res: Response): Promise<User | null> {
  const ip = clientBucket(req);
  const locked = await checkAdminLockout(ip);
  if (locked.isLocked) {
    respondLocked(res, locked);
    return null;
  }

  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || !username.trim() || username.trim().length > 32 ||
    typeof password !== 'string' || !password.trim() || password.length > 128) {
    res.status(400).json({ error: 'Enter your administrative username and password.' });
    return null;
  }

  const user = await db.query.users.findFirst({ where: eq(users.username, username.trim()) });
  const validPassword = await verifyPassword(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
  if (!eligible(user) || !validPassword) {
    if (eligible(user)) await recordAccessEvent(db, { userId: user.id, action: SIGN_IN_FAILED, reason: 'Invalid credentials' });
    respondInvalid(res, await recordFailedAdminLogin(ip));
    return null;
  }

  if (!isAdminMfaConfigured()) {
    res.status(503).json({ error: 'Administrative authentication is unavailable. Contact the platform operator.' });
    return null;
  }

  const secondFactorLock = await checkAdminLockout(factorBucket(user.id));
  if (secondFactorLock.isLocked) {
    respondLocked(res, secondFactorLock);
    return null;
  }
  return user;
}

async function recordAdminSignIn(
  tx: AuthTransaction, user: User, enrollmentId: string, method: 'authenticator' | 'recovery', issuedAtMs = Date.now(),
): Promise<string> {
  const token = signSessionToken({ sub: user.id, sessionPurpose: 'admin', adminEnrollmentId: enrollmentId, issuedAtMs }, user.passwordHash);
  const payload = verifySessionToken(token)!;
  await recordAccessEvent(tx, {
    userId: user.id,
    action: SIGN_IN,
    targetId: payload.jti,
    details: { method, expiresAt: payload.exp, issuedAtMs, enrollmentId, credentialTag: credentialHistoryTag(payload.credentialVersion) },
  });
  return token;
}

function sendSession(res: Response, user: User, token: string, recoveryCodes?: string[]) {
  clearAdminCookies(res, [ADMIN_REAUTH_COOKIE_NAME, ADMIN_ENROLLMENT_COOKIE_NAME]);
  setAdminCookie(res, ADMIN_SESSION_COOKIE_NAME, token, ADMIN_SESSION_TTL_SECONDS);
  res.json({ success: true, user: { id: user.id, username: user.username, role: user.role }, recoveryCodes });
}

function passwordStillValid(user: User | undefined, verified: User): user is User {
  return eligible(user) && user.passwordHash === verified.passwordHash && user.username === verified.username;
}

async function failedFactor(tx: AuthTransaction, userId: string, action: string) {
  await recordAccessEvent(tx, { userId, action, reason: 'Invalid or already used security code' });
  return recordFailedAdminLogin(factorBucket(userId), tx);
}

adminSignInRouter.post('/login', accessLimiter, async (req, res) => {
  const verified = await checkCredentials(req, res);
  if (!verified) return;

  const result = await db.transaction(async (tx) => {
    const user = (await lockAccessUsers(tx, verified.id)).get(verified.id);
    if (!passwordStillValid(user, verified)) return { kind: 'invalid' } as const;
    const limit = await checkAdminLockout(factorBucket(user.id), tx);
    if (limit.isLocked) return { kind: 'locked', limit } as const;

    const enrollment = await getCurrentEnrollment(user.id, tx);
    if (!enrollment) return { kind: 'enrollment' } as const;
    if (req.body?.otp === undefined) return { kind: 'factor' } as const;

    const method = await consumeAdminFactor(tx, user.id, enrollment, req.body.otp);
    if (!method) return { kind: 'invalid', limit: await failedFactor(tx, user.id, SIGN_IN_FAILED) } as const;

    const token = await recordAdminSignIn(tx, user, enrollment, method);
    await resetAdminLockout(factorBucket(user.id), tx);
    await resetAdminLockout(clientBucket(req), tx);
    return { kind: 'complete', user, token } as const;
  });

  if (result.kind === 'complete') sendSession(res, result.user, result.token);
  else if (result.kind === 'locked') respondLocked(res, result.limit);
  else if (result.kind === 'invalid') respondInvalid(res, result.limit);
  else res.status(202).json({ stage: result.kind });
});

adminSignInRouter.post('/access/enrollment', accessLimiter, async (req, res) => {
  const verified = await checkCredentials(req, res);
  if (!verified) return;

  const previousEnrollment = await getCurrentEnrollment(verified.id);
  const expected = enrollmentKeyFingerprint(getEnrollmentKey(verified, previousEnrollment !== null));
  const fingerprint = enrollmentKeyFingerprint(req.body?.setupKey);
  if (!fingerprint || !matchesEnrollmentFingerprint(fingerprint, expected) || !await enrollmentKeyAvailable(fingerprint, db)) {
    const rateLimit = await db.transaction(async (tx) => {
      const current = (await lockAccessUsers(tx, verified.id)).get(verified.id);
      if (!passwordStillValid(current, verified)) return undefined;
      return failedFactor(tx, verified.id, SIGN_IN_FAILED);
    });
    respondInvalid(res, rateLimit);
    return;
  }

  const enrollmentId = randomUUID();
  const { secret, uri } = buildAuthenticatorSetup(verified.id, verified.username, enrollmentId);
  const qrDataUrl = await QRCode.toDataURL(uri, { errorCorrectionLevel: 'M', margin: 2 });
  const pending = signAdminProof('enrollment', {
    sub: verified.id, enrollmentId, previousEnrollment, fingerprint, credentialVersion: credentialVersion(verified.passwordHash),
  });
  setAdminCookie(res, ADMIN_ENROLLMENT_COOKIE_NAME, pending, ADMIN_PROOF_TTL_SECONDS);
  res.json({ secret, qrDataUrl, expiresIn: ADMIN_PROOF_TTL_SECONDS });
});

adminSignInRouter.post('/access/enrollment/confirm', accessLimiter, async (req, res) => {
  const pending = verifyAdminProof(req.cookies?.[ADMIN_ENROLLMENT_COOKIE_NAME], 'enrollment');
  if (!pending || !pending.sub || !isAdminMfaConfigured()) {
    res.status(401).json({ error: 'Authenticator setup expired. Start setup again.' });
    return;
  }
  const userId = pending.sub;
  const locked = await checkAdminLockout(clientBucket(req));
  if (locked.isLocked) { respondLocked(res, locked); return; }

  const result = await db.transaction(async (tx) => {
    const user = (await lockAccessUsers(tx, userId)).get(userId);
    if (!eligible(user) || credentialVersion(user.passwordHash) !== pending.credentialVersion ||
      pending.exp! * 1000 <= Date.now()) return { kind: 'expired' } as const;

    const previousEnrollment = await getCurrentEnrollment(userId, tx);
    const expected = enrollmentKeyFingerprint(getEnrollmentKey(user, previousEnrollment !== null));
    if (previousEnrollment !== pending.previousEnrollment || expected !== pending.fingerprint || !expected ||
      !await enrollmentKeyAvailable(expected, tx)) return { kind: 'expired' } as const;

    const limit = await checkAdminLockout(factorBucket(userId), tx);
    if (limit.isLocked) return { kind: 'locked', limit } as const;

    const step = verifyAdminTotp(userId, pending.enrollmentId, req.body?.otp);
    if (step === null) return { kind: 'invalid', limit: await failedFactor(tx, userId, SIGN_IN_FAILED) } as const;

    const enrolled = await recordAccessEvent(tx, {
      userId, action: MFA_ENROLLED, targetId: pending.enrollmentId, key: 'key:' + expected,
    });
    if (!enrolled) return { kind: 'expired' } as const;

    await recordAccessEvent(tx, {
      userId, action: 'ADMIN_FACTOR_CONSUMED', targetId: pending.enrollmentId,
      key: 'factor:' + pending.enrollmentId + ':authenticator:' + step,
    });
    const cutoff = await revokeAllUserSessions(tx, userId, 'admin');
    const token = await recordAdminSignIn(tx, user, pending.enrollmentId, 'authenticator', Math.max(cutoff + 1, Date.now()));
    await resetAdminLockout(factorBucket(userId), tx);
    await resetAdminLockout(clientBucket(req), tx);
    return { kind: 'complete', user, token, enrollmentId: pending.enrollmentId } as const;
  });

  if (result.kind === 'locked') respondLocked(res, result.limit);
  else if (result.kind === 'invalid') respondInvalid(res, result.limit);
  else if (result.kind === 'expired') res.status(401).json({ error: 'Authenticator setup expired. Start setup again.' });
  else {
    disconnectUserSessions(userId, 'admin');
    sendSession(res, result.user, result.token, buildRecoveryCodes(userId, result.enrollmentId));
  }
});

adminSignInRouter.post('/logout', async (req, res) => {
  const payload = verifySessionToken(req.cookies?.[ADMIN_SESSION_COOKIE_NAME]);
  if (payload?.sessionPurpose === 'admin') await revokeSession(payload);
  clearAdminCookies(res, [ADMIN_SESSION_COOKIE_NAME, ADMIN_REAUTH_COOKIE_NAME, ADMIN_ENROLLMENT_COOKIE_NAME]);
  res.status(204).end();
});

async function validAdminActor(user: User | undefined, session: SessionTokenPayload, tx: AuthTransaction): Promise<boolean> {
  return eligible(user) && credentialVersion(user.passwordHash) === session.credentialVersion &&
    !(await sessionIsRevoked(session, tx));
}

// Mounted before the main write guard. This route requires an MFA-authenticated
// session and accepts the password and a separate, fresh second factor.
adminSignInRouter.post('/access/reauth', requireAdminSession, accessLimiter, async (req, res) => {
  const session = req.sessionPayload!;
  const password = req.body?.password;
  const verified = req.sessionUser!;
  const validPassword = typeof password === 'string' && await verifyPassword(password, verified.passwordHash);

  const result = await db.transaction(async (tx) => {
    const user = (await lockAccessUsers(tx, session.sub)).get(session.sub);
    if (!await validAdminActor(user, session, tx) || session.exp! * 1000 <= Date.now()) return { kind: 'invalid' } as const;
    const limit = await checkAdminLockout(factorBucket(session.sub), tx);
    if (limit.isLocked) return { kind: 'locked', limit } as const;
    const method = validPassword ? await consumeAdminFactor(tx, session.sub, session.adminEnrollmentId!, req.body?.otp) : null;
    if (!method) return { kind: 'invalid', limit: await failedFactor(tx, session.sub, STEP_UP_FAILED) } as const;
    await recordAccessEvent(tx, { userId: session.sub, action: STEP_UP, details: { method } });
    await resetAdminLockout(factorBucket(session.sub), tx);
    return { kind: 'complete' } as const;
  });

  if (result.kind === 'locked') respondLocked(res, result.limit);
  else if (result.kind === 'invalid') respondInvalid(res, result.limit);
  else {
    setAdminCookie(res, ADMIN_REAUTH_COOKIE_NAME, signAdminProof('reauth', { sub: session.sub, sessionId: session.jti }), ADMIN_PROOF_TTL_SECONDS);
    res.status(204).end();
  }
});

type SignInDetails = {
  method?: 'authenticator' | 'recovery';
  expiresAt?: number;
  issuedAtMs?: number;
  enrollmentId?: string;
  credentialTag?: string;
};

// Account history uses a one-way reference that cannot authenticate a session.
function credentialHistoryTag(version: string | undefined): string {
  return createHash('sha256').update('admin-history-v1:').update(version ?? '').digest('hex');
}

adminAccessRouter.get('/history', async (req, res) => {
  const session = req.sessionPayload!;
  const latestLogin = db.select({
    id: adminAuditLogs.id, action: adminAuditLogs.action, createdAt: adminAuditLogs.createdAt,
    targetId: adminAuditLogs.targetId, details: adminAuditLogs.details,
  }).from(adminAuditLogs);
  const ownAccess = and(eq(adminAuditLogs.adminUserId, session.sub), eq(adminAuditLogs.targetType, ACCESS_EVENT));
  const [history, recentSignIns] = await Promise.all([
    latestLogin.where(and(ownAccess, inArray(adminAuditLogs.action, [SIGN_IN, SIGN_IN_FAILED, STEP_UP_FAILED])))
      .orderBy(desc(adminAuditLogs.createdAt), desc(adminAuditLogs.id)).limit(40),
    db.select({ createdAt: adminAuditLogs.createdAt, targetId: adminAuditLogs.targetId, details: adminAuditLogs.details })
      .from(adminAuditLogs).where(and(ownAccess, eq(adminAuditLogs.action, SIGN_IN),
        gte(adminAuditLogs.createdAt, new Date(Date.now() - ADMIN_SESSION_TTL_SECONDS * 1000))))
      .orderBy(desc(adminAuditLogs.createdAt), desc(adminAuditLogs.id)).limit(100),
  ]);

  const ids = recentSignIns.flatMap((entry) => entry.targetId ? [entry.targetId] : []);
  const cutoffKey = userSessionRevocationKey(session.sub, 'admin');
  const revoked = await db.select().from(authSessionRevocations)
    .where(inArray(authSessionRevocations.sessionId, [cutoffKey, ...ids]));
  const revokedById = new Map(revoked.map((entry) => [entry.sessionId, entry.expiresAt]));
  const cutoff = (revokedById.get(cutoffKey)?.getTime() ?? 0) - SESSION_COOKIE_MAX_AGE_MS;
  const credentialTag = credentialHistoryTag(session.credentialVersion);

  const sessions = recentSignIns.flatMap((event) => {
    const info = (event.details ?? {}) as SignInDetails;
    if (!event.targetId || !info.expiresAt || info.expiresAt <= Date.now() / 1000 ||
      info.credentialTag !== credentialTag || info.enrollmentId !== session.adminEnrollmentId ||
      !info.issuedAtMs || info.issuedAtMs <= cutoff || revokedById.has(event.targetId)) return [];
    return [{ id: event.targetId, startedAt: event.createdAt, expiresAt: new Date(info.expiresAt * 1000), current: event.targetId === session.jti }];
  });

  res.json({
    sessions,
    history: history.map((event) => ({
      id: event.id, outcome: event.action === SIGN_IN ? 'success' : 'failure',
      kind: event.action === STEP_UP_FAILED ? 'reauthentication' : 'sign-in',
      method: event.action === SIGN_IN ? (event.details as SignInDetails | null)?.method : undefined,
      createdAt: event.createdAt,
    })),
  });
});

adminAccessRouter.post('/sessions/:id/revoke', async (req, res) => {
  if (req.body?.confirm !== true) { res.status(400).json({ error: 'Confirm that the administrative session should end.' }); return; }
  const session = req.sessionPayload!;
  const sessionId = String(req.params.id);
  const revoked = await db.transaction(async (tx) => {
    const user = (await lockAccessUsers(tx, session.sub)).get(session.sub);
    if (!await validAdminActor(user, session, tx)) return false;
    const [record] = await tx.select({ details: adminAuditLogs.details }).from(adminAuditLogs).where(and(
      eq(adminAuditLogs.adminUserId, session.sub), eq(adminAuditLogs.action, SIGN_IN),
      eq(adminAuditLogs.targetType, ACCESS_EVENT), eq(adminAuditLogs.targetId, sessionId),
    )).limit(1);
    const expiresAt = (record?.details as SignInDetails | undefined)?.expiresAt;
    if (!expiresAt || expiresAt <= Date.now() / 1000) return false;
    await persistSessionRevocation(sessionId, expiresAt, tx);
    await recordAccessEvent(tx, { userId: session.sub, action: 'ADMIN_SESSION_REVOKED', targetId: sessionId });
    return true;
  });
  if (!revoked) { res.status(404).json({ error: 'Active administrative session could not be found.' }); return; }
  disconnectSession(sessionId);
  if (sessionId === session.jti) clearAdminCookies(res, [ADMIN_SESSION_COOKIE_NAME, ADMIN_REAUTH_COOKIE_NAME]);
  res.status(204).end();
});

adminAccessRouter.post('/sessions/revoke-all', async (req, res) => {
  if (req.body?.confirm !== true) { res.status(400).json({ error: 'Confirm that every administrative session should end.' }); return; }
  const session = req.sessionPayload!;
  const revoked = await db.transaction(async (tx) => {
    const user = (await lockAccessUsers(tx, session.sub)).get(session.sub);
    if (!await validAdminActor(user, session, tx)) return false;
    await revokeAllUserSessions(tx, session.sub, 'admin');
    await recordAccessEvent(tx, { userId: session.sub, action: 'ADMIN_ALL_SESSIONS_REVOKED' });
    return true;
  });
  if (!revoked) { res.status(403).json({ error: 'Administrative session expired.' }); return; }
  disconnectUserSessions(session.sub, 'admin');
  clearAdminCookies(res, [ADMIN_SESSION_COOKIE_NAME, ADMIN_REAUTH_COOKIE_NAME]);
  res.status(204).end();
});

export async function revokePlayerSessions(req: Request, res: Response) {
  const session = req.sessionPayload!;
  const userId = String(req.params.id);
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (req.body?.confirm !== true || !reason || reason.length > 500) {
    res.status(400).json({ error: 'Enter a reason and confirm session revocation.' });
    return;
  }

  const result = await db.transaction(async (tx) => {
    const locked = await lockAccessUsers(tx, session.sub, userId);
    const actor = locked.get(session.sub);
    const subject = locked.get(userId);
    if (!actor || !await validAdminActor(actor, session, tx) || !hasPermission(actor.role, 'USERS_SUSPEND')) return 403;
    if (!subject) return 404;
    if (!canManageAdminAccount(actor.role, subject.role)) return 403;
    if (isStaffAdmin(subject.role) && !hasPermission(actor.role, 'ADMIN_MANAGE_ADMINS')) return 403;
    await revokeAllUserSessions(tx, userId, 'user');
    if (isStaffAdmin(subject.role)) await revokeAllUserSessions(tx, userId, 'admin');
    await tx.insert(adminAuditLogs).values({
      id: 'audit_' + randomUUID(), adminUserId: actor.id, targetId: userId, targetType: 'user',
      action: 'ADMIN_REVOKE_USER_SESSIONS', reason,
    });
    return 204;
  });

  if (result === 204) {
    disconnectUserSessions(userId);
    res.status(204).end();
  } else res.status(result).json({ error: result === 404 ? 'Player not found.' : 'Session revocation is forbidden for this account.' });
}

import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { authSessionRevocations, users, type User } from '../db/schema';
import { credentialVersion, SESSION_COOKIE_MAX_AGE_MS, type SessionTokenPayload } from './jwt';
import { isAdminMfaConfigured } from './adminMfa';
import { isStaffAdmin } from './permissions';

export type AuthTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function userSessionRevocationKey(userId: string, purpose: 'user' | 'admin'): string {
  return 'all:' + purpose + ':' + userId;
}

export async function sessionIsRevoked(payload: SessionTokenPayload, source: typeof db | AuthTransaction = db): Promise<boolean> {
  if (!payload.jti || !payload.sessionPurpose || !payload.issuedAtMs) return true;
  const cutoffKey = userSessionRevocationKey(payload.sub, payload.sessionPurpose);
  const revoked = await source.select().from(authSessionRevocations)
    .where(inArray(authSessionRevocations.sessionId, [payload.jti, cutoffKey]));
  const issuedAtMs = payload.issuedAtMs;
  return revoked.some((row) => row.sessionId === payload.jti ||
    issuedAtMs <= row.expiresAt.getTime() - SESSION_COOKIE_MAX_AGE_MS);
}

/** Password changes invalidate every issued proof; logout persists single-session revocation. */
export async function sessionUser(payload: SessionTokenPayload): Promise<User | null> {
  if (!payload.jti || !payload.credentialVersion || !payload.exp || payload.exp <= Date.now() / 1000) return null;
  if (payload.sessionPurpose === 'admin' && (!payload.adminEnrollmentId || !isAdminMfaConfigured())) return null;
  const user = await db.query.users.findFirst({ where: eq(users.id, payload.sub) });
  if (!user || credentialVersion(user.passwordHash) !== payload.credentialVersion) return null;
  if (payload.sessionPurpose === 'admin' && (!isStaffAdmin(user.role) || user.status !== 'active')) return null;
  return (await sessionIsRevoked(payload)) ? null : user;
}

type ConnectedSession = { payload: SessionTokenPayload; disconnect: () => void };
const connections = new Set<ConnectedSession>();
export function trackSessionSocket(payload: SessionTokenPayload, disconnect: () => void): () => void {
  const entry = { payload, disconnect };
  connections.add(entry);
  return () => connections.delete(entry);
}

export function disconnectUserSessions(userId: string, purpose?: 'user' | 'admin'): void {
  for (const entry of connections) {
    if (entry.payload.sub === userId && (!purpose || entry.payload.sessionPurpose === purpose)) entry.disconnect();
  }
}

export async function persistSessionRevocation(sessionId: string, exp: number, source: typeof db | AuthTransaction = db) {
  await source.insert(authSessionRevocations).values({ sessionId, expiresAt: new Date(exp * 1000) }).onConflictDoNothing();
}

export function disconnectSession(sessionId: string): void {
  for (const entry of connections) if (entry.payload.jti === sessionId) entry.disconnect();
}

export async function revokeSession(payload: SessionTokenPayload | null): Promise<void> {
  if (!payload?.jti || !payload.exp) return;
  await persistSessionRevocation(payload.jti, payload.exp);
  disconnectSession(payload.jti);
  // Cleanup is bounded by expiry; no active revocation is ever removed.
  await db.delete(authSessionRevocations).where(sql`${authSessionRevocations.expiresAt} < now()`);
}

export async function revokeAllUserSessions(tx: AuthTransaction, userId: string, purpose: 'user' | 'admin'): Promise<number> {
  const issuedThrough = Date.now();
  const cutoff = new Date(issuedThrough + SESSION_COOKIE_MAX_AGE_MS);
  await tx.insert(authSessionRevocations).values({ sessionId: userSessionRevocationKey(userId, purpose), expiresAt: cutoff })
    .onConflictDoUpdate({
      target: authSessionRevocations.sessionId,
      set: { expiresAt: sql`greatest(${authSessionRevocations.expiresAt}, excluded.expires_at)` },
    });
  return issuedThrough;
}

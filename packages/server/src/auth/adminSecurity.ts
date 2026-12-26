import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/client';
import { adminAuditLogs, users, type User } from '../db/schema';
import { matchingRecoveryIndex, verifyAdminTotp } from './adminMfa';
import type { AuthTransaction } from './session';

export const ACCESS_INTERNAL = 'admin_access_internal';
export const ACCESS_EVENT = 'admin_access';
export const ACCESS_KEY_PREFIX = 'admin-access:v1:';
export const MFA_ENROLLED = 'ADMIN_MFA_ENROLLED';
export const SIGN_IN = 'ADMIN_SIGN_IN';
export const SIGN_IN_FAILED = 'ADMIN_SIGN_IN_FAILED';
export const STEP_UP = 'ADMIN_STEP_UP';
export const STEP_UP_FAILED = 'ADMIN_STEP_UP_FAILED';

export function accessKey(value: string): string {
  return ACCESS_KEY_PREFIX + value;
}

export function isReservedAccessKey(input: unknown): boolean {
  return typeof input === 'string' && input.trim().toLowerCase().startsWith(ACCESS_KEY_PREFIX);
}

export async function getCurrentEnrollment(userId: string, source: typeof db | AuthTransaction = db): Promise<string | null> {
  const [event] = await source.select({ targetId: adminAuditLogs.targetId }).from(adminAuditLogs)
    .where(and(eq(adminAuditLogs.adminUserId, userId), eq(adminAuditLogs.action, MFA_ENROLLED),
      eq(adminAuditLogs.targetType, ACCESS_INTERNAL)))
    .orderBy(desc(adminAuditLogs.createdAt), desc(adminAuditLogs.id)).limit(1);
  return event?.targetId ?? null;
}

export async function lockAccessUsers(tx: AuthTransaction, ...ids: string[]): Promise<Map<string, User>> {
  const rows = await tx.select().from(users).where(inArray(users.id, ids)).orderBy(users.id).for('update');
  return new Map(rows.map((user) => [user.id, user]));
}

type AccessEvent = {
  userId: string;
  action: string;
  targetId?: string;
  key?: string;
  reason?: string;
  details?: Record<string, unknown>;
};

export async function recordAccessEvent(source: typeof db | AuthTransaction, event: AccessEvent): Promise<boolean> {
  const id = 'audit_' + randomUUID();
  const [inserted] = await source.insert(adminAuditLogs).values({
    id,
    adminUserId: event.userId,
    action: event.action,
    targetType: event.key ? ACCESS_INTERNAL : ACCESS_EVENT,
    targetId: event.targetId ?? event.userId,
    idempotencyKey: event.key ? accessKey(event.key) : null,
    reason: event.reason ?? 'Administrative account security',
    details: event.details,
  }).onConflictDoNothing().returning({ id: adminAuditLogs.id });
  return Boolean(inserted);
}

export async function enrollmentKeyAvailable(fingerprint: string, source: typeof db | AuthTransaction): Promise<boolean> {
  const [used] = await source.select({ id: adminAuditLogs.id }).from(adminAuditLogs)
    .where(eq(adminAuditLogs.idempotencyKey, accessKey('key:' + fingerprint))).limit(1);
  return !used;
}

/** The existing unique audit key atomically consumes a valid TOTP time step or recovery code. */
export async function consumeAdminFactor(
  tx: AuthTransaction, userId: string, enrollmentId: string, input: unknown, authenticatorOnly = false,
): Promise<'authenticator' | 'recovery' | null> {
  const step = verifyAdminTotp(userId, enrollmentId, input);
  const recoveryIndex = step === null && !authenticatorOnly ? matchingRecoveryIndex(userId, enrollmentId, input) : null;
  if (step === null && recoveryIndex === null) return null;
  const method = step === null ? 'recovery' : 'authenticator';
  const inserted = await recordAccessEvent(tx, {
    userId,
    action: 'ADMIN_FACTOR_CONSUMED',
    targetId: enrollmentId,
    key: 'factor:' + enrollmentId + ':' + method + ':' + (step ?? recoveryIndex),
  });
  return inserted ? method : null;
}

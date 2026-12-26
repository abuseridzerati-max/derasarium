import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../db/client';
import { adminLockoutAttempts } from '../db/schema';
import type { AuthTransaction } from './session';

export const MAX_ADMIN_LOGIN_ATTEMPTS = 5;
export const ADMIN_LOCKOUT_DURATION_MS = 60 * 60 * 1000;

export type LockoutStatus = {
  isLocked: boolean;
  attemptCount: number;
  remainingMs: number;
  message?: string;
};

function lockoutStatus(attemptCount: number, lockedUntil: Date | null): LockoutStatus {
  const remainingMs = lockedUntil ? Math.max(0, lockedUntil.getTime() - Date.now()) : 0;
  return remainingMs > 0
    ? { isLocked: true, attemptCount, remainingMs, message: 'Admin login is locked for ' + Math.ceil(remainingMs / 60_000) + ' minute(s) due to 5 consecutive failed attempts.' }
    : { isLocked: false, attemptCount, remainingMs: 0 };
}

export async function checkAdminLockout(bucket: string, source: typeof db | AuthTransaction = db): Promise<LockoutStatus> {
  const record = await source.query.adminLockoutAttempts.findFirst({ where: eq(adminLockoutAttempts.ipAddress, bucket) });
  return lockoutStatus(record?.attemptCount ?? 0, record?.lockedUntil ?? null);
}

export async function recordFailedAdminLogin(bucket: string, source: typeof db | AuthTransaction = db): Promise<LockoutStatus> {
  const now = new Date();
  const lockedUntil = new Date(now.getTime() + ADMIN_LOCKOUT_DURATION_MS);
  const nextCount = sql`case
    when ${adminLockoutAttempts.lockedUntil} <= ${now} then 1
    else ${adminLockoutAttempts.attemptCount} + 1
  end`;
  const [record] = await source.insert(adminLockoutAttempts).values({
    id: 'lockout_' + randomUUID(), ipAddress: bucket, attemptCount: 1, lastAttemptAt: now,
  }).onConflictDoUpdate({
    target: adminLockoutAttempts.ipAddress,
    set: {
      attemptCount: nextCount,
      lockedUntil: sql`case
        when ${adminLockoutAttempts.lockedUntil} > ${now} then ${adminLockoutAttempts.lockedUntil}
        when ${nextCount} >= ${MAX_ADMIN_LOGIN_ATTEMPTS} then ${lockedUntil}::timestamptz
        else null
      end`,
      lastAttemptAt: now,
    },
  }).returning();
  return lockoutStatus(record!.attemptCount, record!.lockedUntil);
}

export async function resetAdminLockout(bucket: string, source: typeof db | AuthTransaction = db): Promise<void> {
  await source.update(adminLockoutAttempts).set({ attemptCount: 0, lockedUntil: null, lastAttemptAt: new Date() })
    .where(eq(adminLockoutAttempts.ipAddress, bucket));
}

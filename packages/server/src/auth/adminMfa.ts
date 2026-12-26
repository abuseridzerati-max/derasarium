import { createHash, hkdfSync, timingSafeEqual } from 'node:crypto';
import { generateURI, ScureBase32Plugin, verifySync } from 'otplib';
import { getAppEnvironment } from '../config/environment';

const HEX_KEY = /^[a-f0-9]{64}$/i;
const base32 = new ScureBase32Plugin();
const RECOVERY_COUNT = 10;

export function isAdminMfaConfigured(): boolean {
  return HEX_KEY.test(process.env.ADMIN_MFA_SECRET ?? '');
}

function deriveBytes(purpose: string, userId: string, enrollmentId: string, size: number): Buffer {
  const key = process.env.ADMIN_MFA_SECRET;
  if (!key || !HEX_KEY.test(key)) throw new Error('Administrative authentication is unavailable.');
  const context = JSON.stringify(['derasarium-admin-mfa-v1', getAppEnvironment(), purpose, userId, enrollmentId]);
  return Buffer.from(hkdfSync('sha256', Buffer.from(key, 'hex'), Buffer.alloc(0), context, size));
}

export function deriveAdminTotp(userId: string, enrollmentId: string): string {
  return base32.encode(deriveBytes('totp', userId, enrollmentId, 20));
}

export function buildAuthenticatorSetup(userId: string, username: string, enrollmentId: string) {
  const secret = deriveAdminTotp(userId, enrollmentId);
  const issuer = 'Derasarium Command Center (' + getAppEnvironment() + ')';
  return { secret, uri: generateURI({ issuer, label: username, secret }) };
}

export function verifyAdminTotp(userId: string, enrollmentId: string, input: unknown, epoch?: number): number | null {
  if (typeof input !== 'string' || !/^\d{6}$/.test(input)) return null;
  const result = verifySync({ strategy: 'totp', secret: deriveAdminTotp(userId, enrollmentId), token: input, epoch, epochTolerance: 30 });
  return result.valid && 'timeStep' in result ? result.timeStep : null;
}

export function buildRecoveryCodes(userId: string, enrollmentId: string): string[] {
  return Array.from({ length: RECOVERY_COUNT }, (_, index) => {
    const code = deriveBytes('recovery-' + index, userId, enrollmentId, 12).toString('hex').toUpperCase();
    return code.match(/.{6}/g)!.join('-');
  });
}

export function matchingRecoveryIndex(userId: string, enrollmentId: string, input: unknown): number | null {
  if (typeof input !== 'string' || input.length > 32) return null;
  const normalized = input.replace(/-/g, '').toLowerCase();
  if (!/^[a-f0-9]{24}$/.test(normalized)) return null;

  const candidate = Buffer.from(normalized, 'hex');
  let match: number | null = null;
  for (let index = 0; index < RECOVERY_COUNT; index++) {
    if (timingSafeEqual(candidate, deriveBytes('recovery-' + index, userId, enrollmentId, 12))) match = index;
  }
  return match;
}

export function getEnrollmentKey(user: { id: string; username: string }, enrolled: boolean): string | null {
  let keys: unknown;
  try {
    keys = JSON.parse(process.env.ADMIN_ENROLLMENT_KEYS ?? '{}');
  } catch {
    return null;
  }
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return null;
  const entries = keys as Record<string, unknown>;
  const usernameKey = 'username:' + user.username;
  const key = Object.hasOwn(entries, user.id) ? entries[user.id] :
    !enrolled && Object.hasOwn(entries, usernameKey) ? entries[usernameKey] : null;
  return typeof key === 'string' && HEX_KEY.test(key) ? key.toLowerCase() : null;
}

export function enrollmentKeyFingerprint(input: unknown): string | null {
  if (typeof input !== 'string' || !HEX_KEY.test(input)) return null;
  return createHash('sha256').update(Buffer.from(input, 'hex')).digest('hex');
}

export function matchesEnrollmentFingerprint(candidate: string | null, expected: string | null): boolean {
  return candidate !== null && expected !== null &&
    timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(expected, 'hex'));
}

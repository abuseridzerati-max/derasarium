import './require-disposable-test-database';
import { pool } from '../packages/server/src/db/client';
import { signAdminProof, signSessionToken, verifySessionToken } from '../packages/server/src/auth/jwt';
import { ADMIN_REAUTH_COOKIE_NAME, ADMIN_SESSION_COOKIE_NAME } from '../packages/server/src/auth/middleware';

const FIXTURE_ENROLLMENT_ID = '116a3ab9-e660-48b0-ad0a-ed68c369bf01';
// This module cannot be imported unless the disposable database guard succeeds.
process.env.ADMIN_MFA_SECRET ??= '78'.repeat(32);

/** Test-only proof issued from an actual isolated account, using the production token format. */
export async function fixtureSession(userId: string, purpose: 'user' | 'admin' = 'user'): Promise<string> {
  const row = (await pool.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id=$1', [userId])).rows[0];
  if (!row) throw Error('Fixture session account missing');
  return signSessionToken({
    sub: userId, sessionPurpose: purpose, adminEnrollmentId: purpose === 'admin' ? FIXTURE_ENROLLMENT_ID : undefined,
  }, row.password_hash);
}

export async function fixtureAdminCookie(userId: string, { stepUp = true } = {}): Promise<string> {
  const token = await fixtureSession(userId, 'admin');
  const cookie = ADMIN_SESSION_COOKIE_NAME + '=' + token;
  if (!stepUp) return cookie;
  const { jti } = verifySessionToken(token)!;
  return cookie + '; ' + ADMIN_REAUTH_COOKIE_NAME + '=' + signAdminProof('reauth', { sub: userId, sessionId: jti });
}

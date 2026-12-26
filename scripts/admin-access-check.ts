import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

async function main() {
  process.env.JWT_SECRET = 'local-read-only-admin-access-test-secret';

  const { signSessionToken, verifySessionToken, signAdminProof, verifyAdminProof } = await import('../packages/server/src/auth/jwt');
  const { generateSync } = await import('otplib');
  process.env.ADMIN_MFA_SECRET = 'ab'.repeat(32);

  let cases = 0;
  function check(label: string, callback: () => void) {
    callback();
    cases++;
    console.log('  PASS  ' + label);
  }

  const principal = { id: 'staff-a', username: 'Staff.A', role: 'OWNER' };
  const enrollmentId = '80becec7-5ff7-461a-9ef9-1a6996f6481f';
  const secondEnrollmentId = '80becec7-5ff7-461a-9ef9-1a6996f6482f';
  const epoch = 1_710_000_000;

  check('password-only legacy admin and user-purpose proofs cannot elevate', () => {
    const old = signSessionToken({ sub: principal.id, sessionPurpose: 'admin' }, 'hashed-password');
    assert.equal(verifySessionToken(old), null);
    const user = signSessionToken({ sub: principal.id }, 'hashed-password');
    assert.equal(verifySessionToken(user)?.sessionPurpose, 'user');
  });
  check('admin MFA proof is session-bound and cannot authenticate as a session', () => {
    const session = verifySessionToken(signSessionToken({ sub: principal.id, adminEnrollmentId: enrollmentId, sessionPurpose: 'admin' }, 'hashed-password'));
    assert.equal(session?.adminEnrollmentId, enrollmentId);
    const proof = signAdminProof('reauth', { sub: principal.id, sessionId: session!.jti });
    assert.equal(verifyAdminProof(proof, 'reauth')?.sessionId, session!.jti);
    assert.equal(verifySessionToken(proof), null);
    assert.equal(verifyAdminProof(proof, 'enrollment'), null);
  });
  const { deriveAdminTotp, matchingRecoveryIndex, buildRecoveryCodes, verifyAdminTotp, getEnrollmentKey } = await import('../packages/server/src/auth/adminMfa');
  check('TOTP interoperability and enrollment separation', () => {
    const secret = deriveAdminTotp(principal.id, enrollmentId);
    const otp = generateSync({ secret, epoch });
    assert.equal(verifyAdminTotp(principal.id, enrollmentId, otp, epoch), Math.floor(epoch / 30));
    assert.equal(verifyAdminTotp(principal.id, enrollmentId, otp, epoch + 60), null);
    assert.notEqual(deriveAdminTotp(principal.id, secondEnrollmentId), secret);
    assert.notEqual(deriveAdminTotp('staff-b', enrollmentId), secret);
  });
  check('recovery codes have independent enrollment and account scopes', () => {
    const codes = buildRecoveryCodes(principal.id, enrollmentId);
    assert.equal(new Set(codes).size, 10);
    assert.equal(matchingRecoveryIndex(principal.id, enrollmentId, codes[3]!.toLowerCase()), 3);
    assert.equal(matchingRecoveryIndex(principal.id, secondEnrollmentId, codes[3]), null);
    assert.equal(matchingRecoveryIndex('staff-b', enrollmentId, codes[3]), null);
    assert.equal(matchingRecoveryIndex(principal.id, enrollmentId, '123456'), null);
  });
  check('first enrollment accepts the exact operator-configured username', () => {
    process.env.ADMIN_ENROLLMENT_KEYS = JSON.stringify({ 'username:Staff.A': '01'.repeat(32) });
    assert.equal(getEnrollmentKey(principal, false), '01'.repeat(32));
    assert.equal(getEnrollmentKey(principal, true), null);
    assert.equal(getEnrollmentKey({ ...principal, username: 'staff.a' }, false), null);
    process.env.ADMIN_ENROLLMENT_KEYS = JSON.stringify({ 'staff-a': '02'.repeat(32) });
    assert.equal(getEnrollmentKey(principal, true), '02'.repeat(32));
  });
  check('all command and operational routers sit behind MFA and write reauthentication', () => {
    const source = readFileSync('packages/server/src/routes/admin.ts', 'utf8');
    for (const router of ['competitions', 'support', 'partners', 'intelligence', 'command']) {
      assert.ok(source.indexOf('adminRouter.use(requireOwnerAdmin);') >= 0);
      assert.ok(source.indexOf('adminRouter.use(requireOwnerAdmin);') < source.indexOf('adminRouter.use("/' + router + '"'));
    }
  });
  console.log(cases + ' admin access checks passed.');
}

main().catch((error) => { console.error(error); process.exitCode = 1 });


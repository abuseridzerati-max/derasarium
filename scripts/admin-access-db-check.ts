import './require-disposable-test-database';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import express from 'express';
import cookieParser from 'cookie-parser';
import { and, eq, inArray } from 'drizzle-orm';
import { generateSync } from 'otplib';
import { db, pool } from '../packages/server/src/db/client';
import { adminAuditLogs, adminLockoutAttempts, authSessionRevocations, users } from '../packages/server/src/db/schema';
import { ADMIN_SESSION_COOKIE_NAME, attachSession, requireAuth } from '../packages/server/src/auth/middleware';
import { hashPassword } from '../packages/server/src/auth/password';
import { signSessionToken, SESSION_COOKIE_NAME, verifySessionToken } from '../packages/server/src/auth/jwt';
import { fixtureAdminCookie } from './security-test-session';

async function main() {
  const { adminRouter } = await import('../packages/server/src/routes/admin');
  const prefix = 'access_' + randomUUID().slice(0, 10);
  const owner = prefix + '_owner';
  const player = prefix + '_player';
  const moderator = prefix + '_mod';
  const identities = [owner, player, moderator];
  const password = 'DisposableStaffPass12!';
  const setupKey = '83'.repeat(32);
  const passwordHash = await hashPassword(password);
  process.env.ADMIN_ENROLLMENT_KEYS = JSON.stringify({ ['username:' + owner]: setupKey });

  const app = express();
  app.use(express.json(), cookieParser());
  app.use('/api/admin', adminRouter);
  app.get('/player', attachSession, requireAuth, (_req, res) => { res.status(204).end(); });

  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  const request = (path: string, body?: object, cookie?: string) => fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });

  function responseCookie(response: Response, name: string): string {
    return response.headers.getSetCookie().find((item) => item.startsWith(name + '=') && !item.startsWith(name + '=;'))?.split(';', 1)[0] ?? '';
  }

  let passed = 0;
  function pass(label: string) {
    passed++;
    console.log('  PASS  ' + label);
  }

  try {
    await db.insert(users).values([
      { id: owner, username: owner, passwordHash, status: 'active', role: 'OWNER' },
      { id: player, username: player, passwordHash, status: 'active', role: 'user' },
      { id: moderator, username: moderator, passwordHash, status: 'active', role: 'MODERATOR' },
    ]);

    const legacy = ADMIN_SESSION_COOKIE_NAME + '=' + signSessionToken({ sub: owner, sessionPurpose: 'admin' }, passwordHash);
    assert.equal((await request('/api/admin/me', undefined, legacy)).status, 401);
    pass('Signed legacy admin cookies cannot access staff endpoints');

    const credentials = { username: owner, password };
    const gated = await request('/api/admin/login', credentials);
    assert.equal(gated.status, 202);
    assert.equal((await gated.json()).stage, 'enrollment');
    assert.equal(responseCookie(gated, ADMIN_SESSION_COOKIE_NAME), '');
    assert.equal((await request('/api/admin/access/enrollment', { ...credentials, setupKey: 'aa'.repeat(32) })).status, 401);
    pass('A valid password cannot authorize access or enroll without the setup key');

    const setup = await request('/api/admin/access/enrollment', { ...credentials, setupKey });
    assert.equal(setup.status, 200);
    const pending = responseCookie(setup, 'ac_admin_enrollment');
    assert.ok(pending);
    assert.ok(setup.headers.getSetCookie().some((entry) => entry.startsWith(pending) && !entry.includes('Domain=')));
    const { secret, qrDataUrl } = await setup.json() as { secret: string; qrDataUrl: string };
    assert.ok(qrDataUrl.startsWith('data:image/png;base64,'));
    assert.equal((await request('/api/admin/me', undefined, pending)).status, 401);
    assert.equal((await request('/api/admin/access/enrollment/confirm', { otp: 'WRONG' }, pending)).status, 401);
    const code = generateSync({ secret, epoch: Math.floor(Date.now() / 1_000) - 30 });
    const confirmed = await request('/api/admin/access/enrollment/confirm', { otp: code }, pending);
    assert.equal(confirmed.status, 200);
    const authCookie = responseCookie(confirmed, ADMIN_SESSION_COOKIE_NAME);
    const { recoveryCodes } = await confirmed.json() as { recoveryCodes: string[] };
    assert.equal(recoveryCodes.length, 10);
    const me = await request('/api/admin/me', undefined, authCookie);
    assert.equal(me.status, 200);
    assert.equal(me.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
    assert.equal((await me.json()).environment, 'test');
    assert.equal((await request('/api/admin/access/enrollment/confirm', { otp: code }, pending)).status, 401);
    pass('Setup confirms an interoperable TOTP and issues a host-only administrative session exactly once');

    const target = '/api/admin/users/' + player + '/sessions/revoke-all';
    const revocation = { reason: 'Disposable session revocation test', confirm: true };
    assert.equal((await request(target, revocation, authCookie)).status, 428);
    const otherCookie = await fixtureAdminCookie(owner);
    const mismatched = authCookie + '; ' + otherCookie.split('; ')[1];
    assert.equal((await request(target, revocation, mismatched)).status, 428);
    const verified = await request('/api/admin/access/reauth', {
      password, otp: generateSync({ secret }),
    }, authCookie);
    assert.equal(verified.status, 204);
    const stepUpCookie = authCookie + '; ' + responseCookie(verified, 'ac_admin_reauth');
    assert.equal((await request('/api/admin/users/' + owner + '/role', { role: 'user', reason: 'Fixture' }, stepUpCookie)).status, 403);
    pass('Administrative writes require fresh proof bound to that session and protect OWNER accounts');

    const userToken = signSessionToken({ sub: player }, passwordHash);
    const userCookie = SESSION_COOKIE_NAME + '=' + userToken;
    assert.equal((await request('/player', undefined, userCookie)).status, 204);
    assert.equal((await request(target, { reason: 'No confirmation' }, stepUpCookie)).status, 400);
    assert.equal((await request(target, revocation, stepUpCookie)).status, 204);
    assert.equal((await request('/player', undefined, userCookie)).status, 401);
    const newCookie = SESSION_COOKIE_NAME + '=' + signSessionToken({ sub: player }, passwordHash);
    assert.equal((await request('/player', undefined, newCookie)).status, 204);
    pass('Player revoke-all ends issued sessions while allowing new player sign-ins');

    const recovery = { ...credentials, otp: recoveryCodes[0] };
    const recovered = await Promise.all([request('/api/admin/login', recovery), request('/api/admin/login', recovery)]);
    assert.deepEqual(recovered.map((response) => response.status).sort(), [200, 401]);
    const recoveredCookie = responseCookie(recovered.find((response) => response.ok)!, ADMIN_SESSION_COOKIE_NAME);
    assert.equal((await request('/api/admin/me', undefined, recoveredCookie)).status, 200);
    pass('A recovery code is accepted only once across concurrent sign-ins');

    const history = await request('/api/admin/access/history', undefined, stepUpCookie);
    const payload = await history.json() as { sessions: Array<{ id: string; current: boolean }>; history: Array<{ outcome: string; method: string }> };
    assert.equal(payload.sessions.length, 2);
    assert.ok(payload.history.some((event) => event.outcome === 'success' && event.method === 'recovery'));
    assert.ok(payload.history.some((event) => event.outcome === 'failure'));
    const otherSession = payload.sessions.find((event) => !event.current)!;
    assert.equal((await request('/api/admin/access/sessions/' + otherSession.id + '/revoke', { confirm: true }, stepUpCookie)).status, 204);
    assert.equal((await request('/api/admin/me', undefined, recoveredCookie)).status, 403);
    assert.equal((await request('/api/admin/me', undefined, authCookie)).status, 200);
    pass('Login history records MFA outcomes and staff can revoke another session on their account');

    const logs = JSON.stringify(await db.query.adminAuditLogs.findMany({ where: eq(adminAuditLogs.adminUserId, owner) }));
    for (const secretValue of [password, passwordHash, setupKey, secret, ...recoveryCodes]) {
      assert.equal(logs.includes(secretValue), false);
    }
    const moderatorCookie = await fixtureAdminCookie(moderator);
    assert.equal((await request('/api/admin/wallet/reset-coins-all/preview', undefined, moderatorCookie)).status, 403);
    const restricted = ['/competitions/dashboard','/competitions/overview','/competitions/templates',
      '/competitions/instances','/competitions/instances/unknown','/competitions/accounting/summary','/operations']
    const statuses = await Promise.all(restricted.map(async path => (await request('/api/admin'+path, undefined, moderatorCookie)).status))
    assert.deepEqual(statuses, restricted.map(() => 403))
    assert.equal((await request('/api/admin/command/brackets', undefined, moderatorCookie)).status, 200)
    pass('Moderator can inspect bracket progress without access to financial reports or instance economics')
    const detail = await request('/api/admin/users/' + player, undefined, moderatorCookie);
    assert.equal(detail.status, 200);
    const visible = await detail.json();
    assert.equal(visible.user.balances, null);
    assert.deepEqual(visible.recentLedger, []);
    pass('Audit records exclude secret values and staff without wallet permission cannot read balances or preview bulk reset');

    assert.equal((await request('/api/admin/access/sessions/revoke-all', { confirm: true }, stepUpCookie)).status, 204);
    assert.equal((await request('/api/admin/me', undefined, authCookie)).status, 403);
    pass('Self revoke-all invalidates staff sessions without disabling future MFA sign-in');

    const replacementKey = '74'.repeat(32);
    process.env.ADMIN_ENROLLMENT_KEYS = JSON.stringify({ [owner]: replacementKey });
    const replacement = await request('/api/admin/access/enrollment', { ...credentials, setupKey: replacementKey });
    assert.equal(replacement.status, 200);
    const replacementPending = responseCookie(replacement, 'ac_admin_enrollment');
    const { secret: replacementSecret } = await replacement.json() as { secret: string };
    await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, owner));
    assert.equal((await request('/api/admin/access/enrollment/confirm', {
      otp: generateSync({ secret: replacementSecret }),
    }, replacementPending)).status, 401);
    const subsequent = await request('/api/admin/login', { ...credentials, otp: recoveryCodes[1] });
    assert.equal(subsequent.status, 200);
    pass('Credential rotation invalidates pending authenticator replacements and preserves the enrolled recovery path');

    const revokeCookies = [authCookie, recoveredCookie, userCookie, newCookie]
      .map((cookie) => verifySessionToken(cookie.slice(cookie.indexOf('=') + 1))?.jti)
      .filter((id): id is string => Boolean(id));
    if (revokeCookies.length) await db.delete(authSessionRevocations).where(inArray(authSessionRevocations.sessionId, revokeCookies));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.delete(adminAuditLogs).where(inArray(adminAuditLogs.adminUserId, identities));
    await db.delete(authSessionRevocations).where(inArray(authSessionRevocations.sessionId, ['all:admin:' + owner, 'all:user:' + player]));
    await db.delete(adminLockoutAttempts).where(and(eq(adminLockoutAttempts.attemptCount, 0), eq(adminLockoutAttempts.ipAddress, '127.0.0.1')));
    await db.delete(users).where(inArray(users.id, identities));
  }
  console.log(passed + ' admin access database checks passed.');
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => pool.end());

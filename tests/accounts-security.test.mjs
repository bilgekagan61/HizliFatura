import test from 'node:test';
import assert from 'node:assert/strict';
import { pool } from '../server/db.mjs';
import { hashPassword, verifyPassword, createSession, changePassword, userFromToken, canWrite, readCookie, sessionCookie, clearSessionCookie, listActiveSessions, destroySession, revokeUserSession, revokeOtherUserSessions } from '../server/accounts.mjs';

test('password verifier rejects malformed and oversized input', async () => {
  const hash = await hashPassword('correct-password');
  assert.equal(await verifyPassword('correct-password', hash), true);
  assert.equal(await verifyPassword('incorrect-password', hash), false);
  assert.equal(await verifyPassword('x'.repeat(1025), hash), false);
  for (const bad of ['scrypt$salt$hash', 'scrypt$a$' + 'x'.repeat(10000), '', null]) {
    assert.equal(await verifyPassword('password', bad), false);
  }
});

test('missing users cannot write; malformed cookies do not throw', () => {
  assert.equal(canWrite(null), false);
  assert.equal(canWrite({ id: '1' }), false);
  assert.equal(canWrite({ id: '1', roleCode: 'unknown' }), false);
  assert.equal(canWrite({ id: '1', roleCode: 'firma_yoneticisi' }), true);
  assert.equal(canWrite({ id: '1', roleCode: 'sistem_yoneticisi' }), true);
  assert.equal(readCookie({ headers: { cookie: 'hf_session=%ZZ' } }, 'hf_session'), '');
  assert.match(sessionCookie('token', 100), /HttpOnly; SameSite=Lax/);
});

test('password changes invalidate all user sessions and outstanding recovery links', async (t) => {
  const hash = await hashPassword('current-password');
  const first = createSession({ id: '1' }, false);
  const second = createSession({ id: '1' }, true);
  t.mock.method(pool, 'query', async (sql, params) => {
    if (sql.startsWith('SELECT parola_ozeti')) return { rows: [{ parola_ozeti: hash }] };
    assert.match(sql, /sifre_sifirlama_jetonu = NULL/);
    assert.match(sql, /AND parola_ozeti = \$3/);
    assert.equal(params[2], hash);
    return { rows: [{ id: '1' }] };
  });
  await assert.rejects(changePassword('1', 'wrong', 'new-password'), { statusCode: 400 });
  await changePassword('1', 'current-password', 'new-password');
  assert.equal(await userFromToken(first.token), null);
  assert.equal(await userFromToken(second.token), null);
});

test('idle sessions expire without a database query, including remembered sessions', async (t) => {
  const timestamp = Date.now();
  t.mock.method(Date, 'now', () => timestamp);
  const session = createSession({ id: '1' }, true);
  Date.now.mock.mockImplementation(() => timestamp + 30 * 60 * 1000);
  t.mock.method(pool, 'query', async () => { throw new Error('Expired sessions must not query the database'); });
  assert.equal(await userFromToken(session.token), null);
});

test('HTTPS deployment sets Secure on session creation and deletion', (t) => {
  const original = process.env.APP_ORIGIN;
  t.after(() => {
    if (original === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = original;
  });
  process.env.APP_ORIGIN = 'https://invoices.example.test';
  assert.match(sessionCookie('token', 100), /; Secure$/);
  assert.match(clearSessionCookie(), /Max-Age=0; Secure$/);
});

test('active sessions belong only to the requested user and never reveal tokens', () => {
  const first = createSession({ id: 'session-owner' }, false, {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36 Edg/130.0',
    ipAddress: '192.0.2.10',
  });
  const current = createSession({ id: 'session-owner' }, true, {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1',
    ipAddress: '192.0.2.11',
  });
  const other = createSession({ id: 'another-owner' }, false, { ipAddress: '192.0.2.12' });
  const list = listActiveSessions('session-owner', current.token);
  assert.equal(list.length, 2);
  assert.equal(list[0].current, true);
  assert.equal(list[0].device, 'Safari · iOS / iPadOS');
  assert.equal(list[0].remembered, true);
  assert.equal(list[1].device, 'Microsoft Edge · Windows');
  assert.equal(list[1].current, false);
  assert.equal(list[1].ipAddress, '192.0.2.10');
  assert.ok(Number.isFinite(Date.parse(list[1].createdAt)));
  for (const secret of [first.token, current.token, other.token, '192.0.2.12']) {
    assert.equal(JSON.stringify(list).includes(secret), false);
  }
  destroySession(first.token);
  assert.equal(listActiveSessions('session-owner', current.token).length, 1);
  destroySession(current.token);
  destroySession(other.token);
});

test('active sessions exclude idle sessions and expired remembered sessions', async (t) => {
  const timestamp = Date.now();
  t.mock.method(Date, 'now', () => timestamp);
  createSession({ id: 'expiring-owner' }, true);
  Date.now.mock.mockImplementation(() => timestamp + 30 * 60 * 1000);
  assert.deepEqual(listActiveSessions('expiring-owner', ''), []);
});

test('single session revocation enforces ownership and uses a non-authentication ID', async () => {
  const current = createSession({ id: 'revoke-owner' }, false);
  const target = createSession({ id: 'revoke-owner' }, false);
  const [targetRow] = listActiveSessions('revoke-owner', current.token).filter((row) => !row.current);
  assert.match(targetRow.id, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(targetRow.id, target.token);
  assert.equal(await userFromToken(targetRow.id), null);
  assert.throws(() => revokeUserSession('foreign-owner', targetRow.id, ''), { statusCode: 404 });
  assert.equal(listActiveSessions('revoke-owner', current.token).length, 2);
  assert.deepEqual(revokeUserSession('revoke-owner', targetRow.id, current.token), { current: false });
  assert.equal(await userFromToken(target.token), null);
  assert.throws(() => revokeUserSession('revoke-owner', targetRow.id, current.token), { statusCode: 404 });
  const [currentRow] = listActiveSessions('revoke-owner', current.token);
  assert.deepEqual(revokeUserSession('revoke-owner', currentRow.id, current.token), { current: true });
  assert.equal(await userFromToken(current.token), null);
});

test('bulk revocation preserves current and foreign sessions and is safe to repeat', async () => {
  const current = createSession({ id: 'bulk-owner' }, false);
  const other = createSession({ id: 'bulk-owner' }, true);
  const foreign = createSession({ id: 'bulk-foreign' }, false);
  assert.throws(() => revokeOtherUserSessions('bulk-owner', foreign.token), { statusCode: 401 });
  assert.deepEqual(revokeOtherUserSessions('bulk-owner', current.token), { closedCount: 1 });
  assert.equal(await userFromToken(other.token), null);
  assert.equal(listActiveSessions('bulk-owner', current.token).length, 1);
  assert.equal(listActiveSessions('bulk-foreign', foreign.token).length, 1);
  assert.deepEqual(revokeOtherUserSessions('bulk-owner', current.token), { closedCount: 0 });
  destroySession(current.token);
  destroySession(foreign.token);
});

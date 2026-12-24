// Parola sıfırlama bağlantılarının süre ve tek kullanım kurallarını sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPasswordRecovery, requestPasswordReset } from '../server/password-recovery.mjs';
import { createHash } from 'node:crypto';

function fixture() {
  const state = { token: null, expired: false, password: 'old', invalidated: [], calls: [] };
  const recovery = createPasswordRecovery({
    hashPassword: async (password) => `hash:${password}`,
    verifyPassword: async (password, hash) => password === hash,
    invalidateSessions: (id) => state.invalidated.push(id),
    query: async (sql, params) => {
      state.calls.push({ sql, params });
      if (sql.startsWith('SELECT parola_ozeti')) return { rows: [{ parola_ozeti: 'admin-secret' }] };
      if (sql.includes('WHERE lower(eposta)')) {
        if (params[0] !== 'user@example.test') return { rows: [] };
        state.token = params[1];
        return { rows: [{ id: '2' }] };
      }
      assert.match(sql, /WHERE sifre_sifirlama_jetonu = \$1\s+AND sifre_sifirlama_bitis > now\(\)/);
      if (state.token !== params[0] || state.expired) return { rows: [] };
      state.token = null;
      state.password = params[1];
      return { rows: [{ id: '2' }] };
    },
  });
  return { ...recovery, state };
}
const admin = { id: '1', roleCode: 'sistem_yoneticisi' };

test('public recovery response reveals neither account existence nor reset tokens', () => {
  assert.deepEqual(requestPasswordReset('known@example.test'), requestPasswordReset('missing@example.test'));
  assert.deepEqual(Object.keys(requestPasswordReset()), ['message']);
});

test('only an administrator with a verified password can issue recovery', async () => {
  const f = fixture();
  await assert.rejects(f.issuePasswordReset({ id: '2', roleCode: 'firma_yoneticisi' }, 'user@example.test', 'admin-secret'), { statusCode: 403 });
  assert.equal(f.state.calls.length, 0);
  await assert.rejects(f.issuePasswordReset(admin, 'user@example.test', 'wrong'), { statusCode: 403 });
  assert.equal(f.state.token, null);
});

test('reset token is hashed in storage and consumed once, including concurrent requests', async () => {
  const f = fixture();
  const { resetPath } = await f.issuePasswordReset(admin, 'user@example.test', 'admin-secret');
  const token = new URL(resetPath, 'http://localhost').hash.slice(7);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(f.state.token, `reset-v1:${createHash('sha256').update(token).digest('hex')}`);
  assert.ok(!JSON.stringify(f.state.calls).includes(token));
  const results = await Promise.allSettled([f.resetPassword(token, 'new-password'), f.resetPassword(token, 'other-password')]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.deepEqual(f.state.invalidated, ['2']);
  assert.equal(f.state.token, null);
  await assert.rejects(f.resetPassword(token, 'another-password'), { statusCode: 400 });
});

test('expired tokens, legacy tokens and replaced links cannot reset a password', async () => {
  const f = fixture();
  const first = await f.issuePasswordReset(admin, 'user@example.test', 'admin-secret');
  const token = first.resetPath.split('#token=')[1];
  const second = await f.issuePasswordReset(admin, 'user@example.test', 'admin-secret');
  await assert.rejects(f.resetPassword(token, 'new-password'), { statusCode: 400 });
  f.state.expired = true;
  await assert.rejects(f.resetPassword(second.resetPath.split('#token=')[1], 'new-password'), { statusCode: 400 });
  await assert.rejects(f.resetPassword('old-token', 'new-password'), { statusCode: 400 });
  assert.equal(f.state.password, 'old');
  assert.deepEqual(f.state.invalidated, []);
});

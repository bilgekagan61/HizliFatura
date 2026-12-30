import test from 'node:test';
import assert from 'node:assert/strict';
import { pool } from '../server/db.mjs';
import { newPasswordLink, setInitialPassword } from '../server/password-recovery.mjs';
import { createSession, hashPassword, listActiveSessions, manageCustomerAccount, destroySession } from '../server/accounts.mjs';

test('ilk parola bağlantısı yalnız yeni hesapta geçerli ve tek kullanımlıktır', async t => {
  const { digest, resetPath } = newPasswordLink();
  const token = resetPath.split('#token=')[1];
  let consumed = false;
  t.mock.method(pool, 'query', async (sql, params) => {
    assert.match(sql, /sifre_sifirlama_bitis > now\(\)/);
    assert.match(sql, /sifre_sifirlama_bitis = olusturulma \+ interval '48 hours'/);
    assert.match(sql, /silinme_zamani IS NULL/);
    assert.match(sql, /sifre_sifirlama_jetonu = NULL/);
    assert.equal(params[0], digest);
    assert.ok(!digest.includes(token));
    if (consumed) return { rows: [] };
    consumed = true;
    return { rows: [{ id: '2' }] };
  });
  const set = (key, password) => setInitialPassword(key, password, async () => 'test-hash');
  await assert.rejects(set('invalid', 'new-password'), { statusCode: 400 });
  await assert.rejects(set(token, 'short'), { statusCode: 400 });
  const results = await Promise.allSettled([set(token, 'new-password'), set(token, 'another-password')]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.statusCode, 400);
});

test('aktif fatura gönderimi veya işlem kaydı hatası varsa silme geri alınır ve oturum korunur', async t => {
  const admin = { id: '1', roleCode: 'sistem_yoneticisi' };
  const session = createSession({ id: '2' }, false);
  t.after(() => destroySession(session.token));
  const hash = await hashPassword('admin-password');
  let active = true;
  const operations = [];
  t.mock.method(pool, 'query', async () => ({ rows: [{ parola_ozeti: hash }] }));
  t.mock.method(pool, 'connect', async () => ({
    release() {},
    async query(sql) {
      operations.push(sql);
      if (sql.includes('FOR UPDATE')) return { rows: [{ id: '2' }] };
      if (sql.includes('kontor_rezervasyon')) return { rows: active ? [{}] : [] };
      if (sql.includes('INSERT INTO islem_kaydi')) throw new Error('audit error');
      return { rows: [] };
    },
  }));
  const remove = () => manageCustomerAccount(admin, '2', 'delete', { currentPassword: 'admin-password', confirmDelete: true });
  await assert.rejects(remove(), { statusCode: 409 });
  assert.equal(operations.at(-1), 'ROLLBACK');
  assert.ok(!operations.some(sql => sql.includes('UPDATE kullanici')));
  active = false;
  await assert.rejects(remove(), /audit error/);
  assert.equal(operations.at(-1), 'ROLLBACK');
  assert.equal(listActiveSessions('2', session.token).length, 1);
});

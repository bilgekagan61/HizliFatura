import assert from 'node:assert/strict';
import test from 'node:test';
import { pool } from '../server/db.mjs';
import { decideCreditPackage, recordOfficialInvoice, requestCreditPackage } from '../server/credits.mjs';

const result = (...rows) => ({ rows, rowCount: rows.length });
const invoice = { id: '40', issuerKey: '2', gibUuid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' };
const documentNumber = 'ABC2026000000001';
const liveDraft = {
  durum_kod: 'gib_taslagi', gib_ortam: 'canli', portal_fatura_id: invoice.gibUuid,
  kesen_firma_id: '2', gib_gonderen_kullanici_id: '5',
};

function mockTransaction(t, runQuery) {
  const operations = [];
  t.mock.method(pool, 'connect', async () => ({
    async query(sql, params) {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) {
        operations.push(sql);
        return result();
      }
      return runQuery(sql, params);
    },
    release() { operations.push('release'); },
  }));
  return operations;
}

test('An approved live invoice costs its original sender one credit even after retry', async (t) => {
  let row = { ...liveDraft };
  const debits = [];
  const operations = mockTransaction(t, (sql, params) => {
    if (sql.includes('FOR UPDATE')) return result(row);
    if (sql.includes('INSERT INTO kontor_hareket')) {
      debits.push(params);
      return result({ id: '9' });
    }
    assert.match(sql, /UPDATE fatura/);
    assert.deepEqual(params, [invoice.id, documentNumber]);
    row = { ...row, durum_kod: 'resmi_kesildi', resmi_belge_no: documentNumber };
    return result();
  });

  assert.deepEqual(await recordOfficialInvoice(invoice, documentNumber), { charged: true, documentNumber });
  assert.deepEqual(await recordOfficialInvoice(invoice, documentNumber), { charged: false, documentNumber });
  assert.deepEqual(debits, [['5', invoice.id, invoice.gibUuid]]);
  assert.deepEqual(operations, ['BEGIN', 'COMMIT', 'release', 'BEGIN', 'COMMIT', 'release']);
});

test('Test drafts, changed ETTNs and duplicate portal associations cannot debit credits', async (t) => {
  let row = { ...liveDraft, gib_ortam: 'test' };
  let debitAttempts = 0;
  const operations = mockTransaction(t, (sql) => {
    if (sql.includes('FOR UPDATE')) return result(row);
    assert.match(sql, /INSERT INTO kontor_hareket.*|ON CONFLICT/);
    debitAttempts += 1;
    return result();
  });
  await assert.rejects(recordOfficialInvoice(invoice, documentNumber), { statusCode: 409 });
  row = { ...liveDraft, portal_fatura_id: 'different' };
  await assert.rejects(recordOfficialInvoice(invoice, documentNumber), { statusCode: 409 });
  assert.equal(debitAttempts, 0);
  row = liveDraft;
  await assert.rejects(recordOfficialInvoice(invoice, documentNumber), { statusCode: 409 });
  assert.equal(debitAttempts, 1);
  assert.equal(operations.filter((item) => item === 'ROLLBACK').length, 3);
});

test('Only configured packages can be requested and only admins can add their credits once', async (t) => {
  const admin = { id: '1', roleCode: 'sistem_yoneticisi' };
  const member = { id: '5', roleCode: 'operator' };
  let row = { id: '17', kullanici_id: member.id, paket: 'standart', adet: 500, durum: 'bekliyor' };
  let requestExists = false;
  t.mock.method(pool, 'query', async (sql, params) => {
    assert.match(sql, /ON CONFLICT \(kullanici_id\) WHERE durum = 'bekliyor'/);
    assert.deepEqual(params, [member.id, 'standart', 500]);
    if (requestExists) return result();
    requestExists = true;
    return result(row);
  });
  const deposits = [];
  mockTransaction(t, (sql, params) => {
    if (sql.includes('UPDATE kontor_paket_talebi')) {
      assert.deepEqual(params, [row.id, 'onaylandi', admin.id]);
      if (row.durum !== 'bekliyor') return result();
      row = { ...row, durum: 'onaylandi' };
      return result(row);
    }
    if (sql.includes('SELECT * FROM kontor_paket_talebi')) return result(row);
    assert.match(sql, /INSERT INTO kontor_hareket/);
    deposits.push(params);
    return result();
  });
  await assert.rejects(requestCreditPackage(member, 'unlisted'), { statusCode: 400 });
  assert.equal((await requestCreditPackage(member, 'standart')).quantity, 500);
  await assert.rejects(requestCreditPackage(member, 'standart'), { statusCode: 409 });
  await assert.rejects(decideCreditPackage(member, row.id, 'onay'), { statusCode: 403 });
  assert.equal((await decideCreditPackage(admin, row.id, 'onay')).status, 'onaylandi');
  assert.equal((await decideCreditPackage(admin, row.id, 'onay')).status, 'onaylandi');
  assert.deepEqual(deposits, [[member.id, 500, row.id]]);
});

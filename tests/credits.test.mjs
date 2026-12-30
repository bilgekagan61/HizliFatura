// Kontör paketleri, bakiye hareketleri ve Portal taslağı kontör kurallarını sınar.
import assert from 'node:assert/strict';
import test from 'node:test';
import { pool } from '../server/db.mjs';
import { decideCreditPackage, getCreditAccount, listCreditHistory, requestCreditPackage, reserveGibCredit } from '../server/credits.mjs';
import { markInvoiceGib, recordOfficialInvoice } from '../server/records.mjs';

const result = (...rows) => ({ rows, rowCount: rows.length });
const invoice = { id: '40', issuerKey: '2', gibUuid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' };
const documentNumber = 'ABC2026000000001';
const sender = { id: '5' };
const verifiedDraft = { code: 'gib_taslagi', environment: 'PROD', portalId: invoice.gibUuid, message: 'Test Portal taslağı oluşturuldu',
  ok: true, creditReservation: 'aaaaaaaa-bbbb-4ccc-8ddd-000000000000' };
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

test('Credit account summarizes the last seven days of usage, including zero-use days', async (t) => {
  const member = { id: '5', roleCode: 'firma_yoneticisi' };
  t.mock.method(pool, 'query', async (sql, params) => {
    assert.deepEqual(params, [member.id]);
    if (sql.includes('sum(miktar)')) return result({ balance: '42' });
    if (sql.includes('kontor_paket_talebi')) return result();
    assert.match(sql, /generate_series/);
    assert.match(sql, /Europe\/Istanbul/);
    return result({ gun: '2026-12-16', kullanilan: '3' }, { gun: '2026-12-15', kullanilan: '0' });
  });

  const account = await getCreditAccount(member, true);
  assert.equal(account.balance, 42);
  assert.deepEqual(account.dailyUsage, [
    { day: '2026-12-16', used: 3 },
    { day: '2026-12-15', used: 0 },
  ]);
});

test('Kontör geçmişi kullanıcı ve işlem türüyle filtrelenir, sonraki sayfa için kararlı bir imleç kullanılır', async (t) => {
  const admin = { id: '1', roleCode: 'sistem_yoneticisi' };
  const timestamp = '2026-12-24T12:34:56.123456Z';
  const movement = { kaynak: 'hareket', kullanici_id: '5', ad: 'Örnek Kullanıcı', eposta: 'user@example.test',
    tur: 'kullanim', miktar: -1, paket: null, talep_adet: null, fatura_id: '40', zaman: timestamp, cursor_time: timestamp };
  let calls = 0;
  t.mock.method(pool, 'query', async (sql, params) => {
    assert.match(sql, /FROM kontor_hareket/);
    assert.match(sql, /durum = 'reddedildi'/);
    assert.match(sql, /ORDER BY g.zaman DESC, g.kaynak DESC, g.id DESC/);
    assert.match(sql, /Europe\/Istanbul/);
    assert.deepEqual(params, calls++ === 0 ? ['5', 'kullanim', null, null, null, 51, '2026-12-01', '2026-12-24']
      : ['5', 'kullanim', timestamp, 'hareket', '2', 51, '2026-12-01', '2026-12-24']);
    return calls === 1 ? result(...Array.from({ length: 51 }, (_, index) => ({ ...movement, id: String(51 - index) })))
      : result({ ...movement, id: '1' });
  });
  const filters = new URLSearchParams({ kullaniciId: '5', tur: 'kullanim', baslangic: '2026-12-01', bitis: '2026-12-24' });
  const first = await listCreditHistory(admin, filters);
  assert.equal(first.entries.length, 50);
  assert.equal(first.entries[0].name, movement.ad);
  assert.equal(first.entries[0].amount, -1);
  assert.equal(first.nextBefore, `${timestamp}|hareket|2`);
  filters.set('onceki', first.nextBefore);
  const next = await listCreditHistory(admin, filters);
  assert.deepEqual(next.entries.map(({ id }) => id), ['hareket:1']);
  assert.equal(next.nextBefore, null);
});

test('Kontör geçmişi normal kullanıcılara kapalıdır ve geçersiz filtreleri sorgulamadan reddeder', async (t) => {
  const admin = { id: '1', roleCode: 'sistem_yoneticisi' };
  const member = { id: '5', roleCode: 'firma_yoneticisi' };
  const query = t.mock.method(pool, 'query', async () => { throw new Error('Sorgu çalışmamalı'); });
  await assert.rejects(listCreditHistory(member, new URLSearchParams({ kullaniciId: '5' })), { statusCode: 403 });
  for (const filters of [{ kullaniciId: '9223372036854775808' }, { tur: 'gecersiz' }, { onceki: 'hatalı' },
    { onceki: '2026-02-31T12:00:00.000000Z|hareket|1' }, { baslangic: '2026-02-31' },
    { baslangic: '2026-12-25', bitis: '2026-12-24' }, { limit: '51' }]) {
    await assert.rejects(listCreditHistory(admin, new URLSearchParams(filters)), { statusCode: 400 });
  }
  assert.equal(query.mock.callCount(), 0);
});

test('Ana sayfa için son üç sonuçlanmış paket işlemi sorgulanabilir', async (t) => {
  const admin = { id: '1', roleCode: 'sistem_yoneticisi' };
  t.mock.method(pool, 'query', async (sql, params) => {
    assert.match(sql, /\$2 = 'paket' AND g\.tur IN \('yukleme', 'red'\)/);
    assert.deepEqual(params, [null, 'paket', null, null, null, 4, null, null]);
    return result();
  });
  assert.deepEqual(await listCreditHistory(admin, new URLSearchParams({ tur: 'paket', limit: '3' })), { entries: [], nextBefore: null });
});

test('A verified live draft costs the submitting account one credit even after retry', async (t) => {
  let ready = true;
  let reserved = true;
  const debits = [];
  const operations = mockTransaction(t, (sql, params) => {
    if (sql.includes('FOR NO KEY UPDATE')) return result({});
    if (sql.includes('DELETE FROM kontor_rezervasyon')) {
      assert.deepEqual(params, [sender.id, invoice.id, verifiedDraft.creditReservation]);
      if (!reserved) return result();
      reserved = false;
      return result({});
    }
    if (sql.includes('UPDATE fatura')) {
      assert.match(sql, /durum_kod = 'hazir'/);
      assert.deepEqual(params, [invoice.id, 'gib_taslagi', 'canli', invoice.gibUuid, verifiedDraft.message, sender.id, invoice.issuerKey]);
      if (!ready) return result();
      ready = false;
      return result({});
    }
    if (sql.includes('INSERT INTO kontor_hareket')) {
      debits.push(params);
      return result({ id: '9' });
    }
    assert.match(sql, /INSERT INTO islem_kaydi/);
    return result();
  });
  assert.deepEqual(await markInvoiceGib(sender, invoice.id, invoice.issuerKey, verifiedDraft), { charged: true });
  await assert.rejects(markInvoiceGib(sender, invoice.id, invoice.issuerKey, verifiedDraft), { statusCode: 409 });
  assert.deepEqual(debits, [[sender.id, invoice.id, invoice.gibUuid]]);
  assert.deepEqual(operations, ['BEGIN', 'COMMIT', 'release', 'BEGIN', 'ROLLBACK', 'release']);
});

test('Official confirmation only records issuance, including for existing live drafts', async (t) => {
  let row = { ...liveDraft };
  const operations = mockTransaction(t, (sql, params) => {
    if (sql.includes('FOR UPDATE')) return result(row);
    assert.match(sql, /UPDATE fatura/);
    assert.deepEqual(params, [invoice.id, documentNumber]);
    row = { ...row, durum_kod: 'resmi_kesildi', resmi_belge_no: documentNumber };
    return result();
  });

  assert.deepEqual(await recordOfficialInvoice(invoice, documentNumber), { charged: false, documentNumber });
  assert.deepEqual(await recordOfficialInvoice(invoice, documentNumber), { charged: false, documentNumber });
  assert.deepEqual(operations, ['BEGIN', 'COMMIT', 'release', 'BEGIN', 'COMMIT', 'release']);
});

test('Test and unverified drafts are free, and duplicate Portal associations roll back', async (t) => {
  const debits = [];
  const operations = mockTransaction(t, (sql) => {
    if (/UPDATE fatura|FOR NO KEY UPDATE|DELETE FROM kontor_rezervasyon/.test(sql)) return result({});
    if (sql.includes('INSERT INTO kontor_hareket')) debits.push(sql);
    else assert.match(sql, /INSERT INTO islem_kaydi/);
    return result();
  });
  const mark = (changes) => markInvoiceGib(sender, invoice.id, invoice.issuerKey, { ...verifiedDraft, ...changes });
  assert.deepEqual(await mark({ code: 'gib_test_taslagi', environment: 'TEST' }), { charged: false });
  assert.deepEqual(await mark({ code: 'gib_kontrol', portalId: null, ok: false }), { charged: false });
  await assert.rejects(mark({ portalId: null }), { statusCode: 400 });
  assert.equal(debits.length, 0);
  await assert.rejects(mark({}), { statusCode: 409 });
  assert.equal(debits.length, 1);
  assert.deepEqual(operations.slice(-3), ['BEGIN', 'ROLLBACK', 'release']);
});

test('An empty or fully reserved balance stops a live draft before reserving it', async (t) => {
  const operations = mockTransaction(t, (sql) => {
    if (sql.includes('FOR NO KEY UPDATE')) return result({});
    assert.match(sql, /AS available/);
    return result({ available: '0' });
  });
  await assert.rejects(reserveGibCredit(sender.id, invoice.id, invoice.issuerKey), { statusCode: 402 });
  assert.deepEqual(operations, ['BEGIN', 'ROLLBACK', 'release']);
});

test('Package requests and approvals notify the right accounts once', async (t) => {
  const admin = { id: '1', roleCode: 'sistem_yoneticisi' };
  const member = { id: '5', roleCode: 'firma_yoneticisi', name: 'Örnek Kullanıcı' };
  let row = { id: '17', kullanici_id: member.id, paket: 'standart', adet: 500, durum: 'bekliyor' };
  let requestExists = false;
  const notices = [];
  const deposits = [];
  mockTransaction(t, (sql, params) => {
    if (sql.includes('FOR NO KEY UPDATE')) return result({ id: member.id });
    if (sql.includes('INSERT INTO kontor_paket_talebi')) {
      assert.match(sql, /ON CONFLICT \(kullanici_id\) WHERE durum = 'bekliyor'/);
      assert.deepEqual(params, [member.id, 'standart', 500]);
      if (requestExists) return result();
      requestExists = true;
      return result(row);
    }
    if (sql.includes('SELECT id FROM kullanici')) {
      assert.match(sql, /rol_id = 'sistem_yoneticisi'/);
      return result({ id: admin.id });
    }
    if (sql.includes('INSERT INTO bildirim')) {
      notices.push(params);
      return result({ id: '18' });
    }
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
  await assert.rejects(requestCreditPackage(admin, 'standart'), { statusCode: 403 });
  assert.equal((await requestCreditPackage(member, 'standart')).quantity, 500);
  await assert.rejects(requestCreditPackage(member, 'standart'), { statusCode: 409 });
  assert.deepEqual(notices, [
    [admin.id, 'bilgi', 'Yeni kontör talebi',
      'Örnek Kullanıcı, Standart paketi için 500 kontör talep etti.', 'account.html#kontor-talepleri'],
    [member.id, 'bilgi', 'Kontör talebiniz alındı',
      'Standart paketi için 500 kontör talebiniz yönetici onayı bekliyor.', 'account.html#kontorlerim'],
  ]);
  await assert.rejects(decideCreditPackage(member, row.id, 'onay'), { statusCode: 403 });
  assert.equal((await decideCreditPackage(admin, row.id, 'onay')).status, 'onaylandi');
  assert.equal((await decideCreditPackage(admin, row.id, 'onay')).status, 'onaylandi');
  assert.deepEqual(deposits, [[member.id, 500, row.id]]);
  assert.equal(notices.length, 3);
  assert.deepEqual(notices.at(-1), [member.id, 'basari', 'Kontör talebiniz onaylandı',
    'Standart paketinden 500 kontör hesabınıza eklendi.', 'account.html#kontorlerim']);
});

test('silinen hesap yeni kontör talebi veya rezervasyon oluşturamaz', async t => {
  mockTransaction(t, sql => {
    assert.match(sql, /silinme_zamani IS NULL FOR NO KEY UPDATE/);
    return result();
  });
  await assert.rejects(requestCreditPackage({ id: '5', roleCode: 'firma_yoneticisi' }, 'standart'), { statusCode: 403 });
  await assert.rejects(reserveGibCredit(sender.id, invoice.id, invoice.issuerKey), { statusCode: 403 });
});

test('A notification write failure rolls back the package request', async (t) => {
  const operations = mockTransaction(t, (sql) => {
    if (sql.includes('INSERT INTO kontor_paket_talebi')) return result({ id: '17' });
    if (sql.includes('SELECT id FROM kullanici')) return result({ id: '1' });
    assert.match(sql, /INSERT INTO bildirim/);
    throw new Error('notification write failed');
  });
  await assert.rejects(requestCreditPackage({ id: '5', roleCode: 'firma_yoneticisi' }, 'standart'), /notification write failed/);
  assert.deepEqual(operations, ['BEGIN', 'ROLLBACK', 'release']);
});

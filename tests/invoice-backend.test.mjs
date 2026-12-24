// Sunucudaki firma ve fatura doğrulaması ile kayıt kurallarını sınar.
import assert from 'node:assert/strict';
import test from 'node:test';
import { pool } from '../server/db.mjs';
import { createFirm, updateFirm, listFirms, invoiceStatistics, invoiceStatusCounts, listInvoices, updateInvoice } from '../server/records.mjs';
import { toDatabaseInvoice } from '../server/record-map.mjs';

const user = { id: '1' };
const url = params => new URL('http://localhost/api/faturalar?' + params);

test('firma ekleme ve güncellemede geçersiz alanlar bağlantı açılmadan reddedilir', async t => {
  const connect = t.mock.method(pool, 'connect', () => assert.fail('Beklenmeyen bağlantı'));
  const firm = { name: 'Örnek', title: 'Örnek AŞ', taxOffice: 'Merkez', vkn: '0123456789' };
  for (const invalid of [{ name: {} }, { title: ['Firma'] }, { taxOffice: true }, { address: 'A\0B' },
    { vkn: '0123456789a' }, { vkn: ['0123456789'] }]) {
    await assert.rejects(createFirm(user, { ...firm, ...invalid }), { statusCode: 400 });
    await assert.rejects(updateFirm(user, '2', { ...firm, ...invalid }), { statusCode: 400 });
  }
  assert.equal(connect.mock.callCount(), 0);
});

test('firma ve fatura aramalarında metin ayrı SQL parametresi olarak gönderilir', async t => {
  const query = t.mock.method(pool, 'query', async () => ({ rows: [] }));
  const term = "O'Connor & Ortakları";
  const filters = url(new URLSearchParams({ q: term }));
  await listFirms(user, filters);
  await listInvoices(user, filters);
  const [firm, invoice] = query.mock.calls.map(call => call.arguments);
  assert.ok(!firm[0].includes(term) && !invoice[0].includes(term));
  assert.deepEqual(firm[1], ['%' + term + '%', user.id]);
  assert.deepEqual(invoice[1], [null, null, null, term, user.id, null]);
});

test('geçersiz tarih, firma ve durum filtreleri sorgudan önce reddedilir', async t => {
  const query = t.mock.method(pool, 'query', async () => ({ rows: [] }));
  for (const params of ['baslangic=2026-02-29', 'bitis=2026-01-01abc', 'baslangic=2026-12-10&bitis=2026-12-01',
    'firmaId=abc', 'firmaId=0', 'firmaId=9223372036854775808', 'durum=yanlis']) {
    await assert.rejects(listInvoices(user, url(params)), { statusCode: 400 });
  }
  await assert.rejects(invoiceStatusCounts(user, '2026-02-31'), { statusCode: 400 });
  await assert.rejects(invoiceStatistics(user, url('gorunum=firma&firmaId=abc')), { statusCode: 400 });
  assert.equal(query.mock.callCount(), 0);
  await listInvoices(user, url('baslangic=2024-02-29&bitis=2024-02-29&firmaId=7&durum=hazir'));
  assert.deepEqual(query.mock.calls[0].arguments[1], ['2024-02-29', '2024-02-29', '7', null, '1', 'hazir']);
  await listInvoices(user, url('durum=tumu'));
  assert.equal(query.mock.calls[1].arguments[1][5], null);
});

test('fatura tarihi tam ve geçerli olmalıdır', () => {
  for (const issueDate of ['2026-12-14abc', '2026-02-29', '0000-01-01', ' ', ['2026-01-01']]) {
    assert.throws(() => toDatabaseInvoice({ issueDate }, null), { statusCode: 400 });
  }
  assert.equal(toDatabaseInvoice({ issueDate: '2024-02-29' }, null).fields.fatura_tarihi, '2024-02-29');
});

test('güncelleme için ekrandan gönderilen durum yerine kayıtlı durum denetlenir', async t => {
  let status;
  const commands = [];
  t.mock.method(pool, 'connect', async () => ({
    async query(sql) {
      commands.push(sql.trim().split(/\s+/)[0]);
      return { rows: [{ durum_kod: status, gib_ortam: 'test' }] };
    },
    release() {},
  }));
  for (status of ['gib_test_taslagi', 'gib_taslagi', 'gib_kontrol', 'resmi_kesildi']) {
    commands.length = 0;
    await assert.rejects(updateInvoice(user, '5', { status: 'Hazır' }), { statusCode: 409 });
    assert.deepEqual(commands, ['BEGIN', 'SELECT', 'ROLLBACK']);
  }
});

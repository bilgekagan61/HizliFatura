// Tekrarlanan fatura kaydı isteklerinin ve yeniden denemelerin tutarlılığını sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmedInvoices, createInvoiceSubmission } from '../public/js/invoice-submission.js';
import { fieldsForInvoiceWarning } from '../public/js/invoice-validation.js';

test('manual save ignores a second submission while the first is pending', async () => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const calls = [];
  const save = createInvoiceSubmission({
    makeRecord: (draft) => ({ ...draft, uuid: 'one-request' }),
    request: async (path, options) => {
      calls.push(options?.method || 'GET');
      if (!options) { await pending; return { invoices: [] }; }
      return { invoices: [{ id: '1', uuid: 'one-request' }] };
    },
  });
  const first = save({ total: 100 });
  assert.deepEqual(await save({ total: 100 }), { ignored: true });
  finish();
  assert.equal((await first).invoice.id, '1');
  assert.deepEqual(calls, ['GET', 'POST']);
});

test('failed manual save unlocks and retries with the same request key', async () => {
  const keys = [];
  let made = 0;
  let fail = true;
  const save = createInvoiceSubmission({
    makeRecord: (draft) => ({ ...draft, uuid: `request-${++made}` }),
    request: async (path, options) => {
      if (!options) return { invoices: [] };
      keys.push(JSON.parse(options.body).invoices[0].uuid);
      if (fail) { fail = false; throw new Error('offline'); }
      return { invoices: [{ id: '1', uuid: keys.at(-1) }] };
    },
  });
  await assert.rejects(save({ total: 100 }), /offline/);
  assert.equal((await save({ total: 100 })).invoice.id, '1');
  assert.deepEqual(keys, ['request-1', 'request-1']);
  assert.equal(made, 1);
});

test('changing a failed draft creates a new request key', async () => {
  let made = 0;
  const keys = [];
  const save = createInvoiceSubmission({
    makeRecord: (draft) => ({ ...draft, uuid: `request-${++made}` }),
    request: async (path, options) => {
      if (!options) return { invoices: [] };
      keys.push(JSON.parse(options.body).invoices[0].uuid);
      throw new Error('offline');
    },
  });
  await assert.rejects(save({ total: 100 }));
  await assert.rejects(save({ total: 200 }));
  assert.deepEqual(keys, ['request-1', 'request-2']);
});

test('editing an invoice only updates that invoice, without writing a firm', async () => {
  const calls = [];
  const save = createInvoiceSubmission({
    makeRecord() { throw new Error('unexpected create'); },
    request: async (path, options) => { calls.push({ path, options }); return { invoice: { id: '3' } }; },
  });
  const result = await save({ total: 200, issuerKey: '5' }, { id: '3', total: 100 });
  assert.equal(result.updated, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/faturalar/3');
  assert.equal(calls[0].options.method, 'PUT');
  assert.equal(JSON.parse(calls[0].options.body).total, 200);
});

test('doğrulanamayan kayıt başarı sayılmaz, yeniden denemede aynı anahtar kullanılır', async () => {
  const keys = [];
  const save = createInvoiceSubmission({
    makeRecord: () => ({ uuid: 'key-' + keys.length }),
    request: async (path, options) => {
      if (!options) return { invoices: [] };
      const [record] = JSON.parse(options.body).invoices;
      keys.push(record.uuid);
      return keys.length === 1 ? { invoices: [] } : { invoices: [{ id: '2', uuid: record.uuid }] };
    },
  });
  await assert.rejects(save({ total: 40 }), /doğrulanamadı/);
  assert.equal((await save({ total: 40 })).invoice.id, '2');
  assert.deepEqual(keys, ['key-0', 'key-0']);
});

test('eksik veya başka faturaya ait yanıtla güncelleme tamamlanmaz', async () => {
  for (const result of [{}, { invoice: null }, { invoice: { id: '4' } }]) {
    const save = createInvoiceSubmission({ request: async () => result });
    await assert.rejects(save({}, { id: '3' }), /doğrulanamadı/);
  }
});

test('toplu kayıt yanıtında sayı, sıra ve kayıt kimliği doğrulanır', () => {
  const records = [{ uuid: 'a' }, { uuid: 'b' }];
  const a = { id: '1', uuid: 'a' }, b = { id: '2', uuid: 'b' };
  for (const invoices of [undefined, [a], [b, a], [a, null], [a, { uuid: 'b' }]]) {
    assert.throws(() => confirmedInvoices({ invoices }, records), /doğrulanamadı/);
  }
  assert.deepEqual(confirmedInvoices({ invoices: [a, b] }, records), [a, b]);
});

test('invoice warnings point to the correct inputs', () => {
  assert.deepEqual(fieldsForInvoiceWarning('Kesen firma VKN kontrol et'), ['issuerVkn']);
  assert.deepEqual(fieldsForInvoiceWarning('Kesen firma vergi dairesi yok'), ['issuerTaxOffice']);
  assert.deepEqual(fieldsForInvoiceWarning('TC/VKN kontrol et'), ['taxId']);
  assert.deepEqual(fieldsForInvoiceWarning('Ad soyad bulunamadı'), ['firstName', 'lastName']);
  assert.deepEqual(fieldsForInvoiceWarning('Adres bulunamadı'), ['city', 'district']);
  assert.deepEqual(fieldsForInvoiceWarning('Tutar sıfırdan büyük bir sayı olmalıdır'), ['total']);
});

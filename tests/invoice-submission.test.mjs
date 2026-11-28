import test from 'node:test';
import assert from 'node:assert/strict';
import { createInvoiceSubmission } from '../public/js/invoice-submission.js';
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
      return { invoices: [{ id: '1' }] };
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
      return { invoices: [{ id: '1' }] };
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

test('invoice warnings point to the correct inputs', () => {
  assert.deepEqual(fieldsForInvoiceWarning('Kesen firma VKN kontrol et'), ['issuerVkn']);
  assert.deepEqual(fieldsForInvoiceWarning('Kesen firma vergi dairesi yok'), ['issuerTaxOffice']);
  assert.deepEqual(fieldsForInvoiceWarning('TC/VKN kontrol et'), ['taxId']);
  assert.deepEqual(fieldsForInvoiceWarning('Ad soyad bulunamadı'), ['firstName', 'lastName']);
  assert.deepEqual(fieldsForInvoiceWarning('Adres bulunamadı'), ['city', 'district']);
  assert.deepEqual(fieldsForInvoiceWarning('Tutar sıfırdan büyük bir sayı olmalıdır'), ['total']);
});

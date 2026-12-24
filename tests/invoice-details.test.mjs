// Fatura satırı hesaplamaları, notlar ve Portal alanlarının doğrulanmasını sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromDatabaseInvoice, toDatabaseInvoice } from '../server/record-map.mjs';
import { blankClosedFields, fieldRulesOf } from '../public/js/fields.js';
import { invoiceEditRestriction, invoiceLines, validatePortalDetails } from '../public/js/invoice-details.js';
import { toGibPortalInvoice, validateGibDraft } from '../server/gib-adapter.mjs';
import { toGibDraftPayload } from '../server/gib-portal.mjs';

test('yalnızca Hazır ve Kontrol durumundaki faturalar düzenlenebilir', () => {
  for (const status of ['Hazır', 'Kontrol']) assert.equal(invoiceEditRestriction(status), '');
  for (const status of ['GİB Kontrol', 'GİB Test Taslağı', 'GİB Taslağı', 'Resmi Kesildi', undefined]) {
    assert.match(invoiceEditRestriction(status), /Hazır.*Kontrol/);
  }
});

const item = { name: 'Danışmanlık', quantity: 2, unit: 'HUR', unitPrice: 100, discountRate: 10, vatRate: 20 };
const document = {
  issueTime: '16:07:29', invoiceType: 'SATIŞ', currency: 'EUR', currencyRate: 40, country: 'Almanya',
  addressLine: 'Örnek Sokak 1', taxOffice: 'Merkez', dispatchNumber: 'IRS-1', dispatchDate: '2026-11-27',
  note: 'Birinci satır\nİkinci satır', items: [item, { ...item, name: 'İkinci Hizmet', quantity: 1.5, unitPrice: 200, discountRate: 0, vatRate: 10 }],
};

test('discount and different VAT rates are totaled line by line', () => {
  const { details, issues } = validatePortalDetails(document);
  assert.deepEqual(issues, []);
  assert.deepEqual(details.totals, { lineAmount: 500, discountAmount: 20, net: 480, vat: 66, gross: 546 });
  const quick = validatePortalDetails({ ...document, items: [{ ...item, unitPrice: '', discountRate: 0, grossInput: 1585 }] });
  assert.deepEqual(quick.issues, []);
  assert.deepEqual(quick.details.totals, { lineAmount: 1320.83, discountAmount: 0, net: 1320.83, vat: 264.17, gross: 1585 });
});

test('impossible and malformed invoice dates are rejected', () => {
  const invoice = { customerType: 'person', firstName: 'Örnek', lastName: 'Alıcı', taxId: '11111111111', total: 10 };
  for (const issueDate of ['2026-02-31', '2026-02-29', 'invalid']) {
    assert.throws(() => toDatabaseInvoice({ ...invoice, issueDate }, '1'), { statusCode: 400, message: 'Fatura tarihi geçersiz.' });
  }
  const leapDay = toDatabaseInvoice({ ...invoice, issueDate: '2024-02-29' }, '1');
  assert.equal(leapDay.fields.fatura_tarihi, '2024-02-29');
  assert.equal(leapDay.durum, 'hazir');
  const omitted = toDatabaseInvoice(invoice, '1');
  assert.match(omitted.fields.fatura_tarihi, /^\d{4}-\d{2}-\d{2}$/);
});

test('invalid exchange rate, dispatch pair and item entries are rejected', () => {
  const broken = validatePortalDetails({ ...document, currencyRate: '', dispatchDate: '2026-02-31',
    items: [{ ...item, unit: 'XX', discountRate: 105 }] });
  assert.deepEqual(broken.issues.map(({ field }) => field), ['currencyRate', 'dispatchDate', 'item-0-unit', 'item-0-discountRate']);
  assert.throws(() => toDatabaseInvoice({ portalDetails: { ...document, items: [] } }, '1'), { statusCode: 400 });
});

test('new fields survive storage and produce the expected GİB sale payload', () => {
  const mapped = toDatabaseInvoice({ issueDate: '2026-11-28', customerType: 'person', firstName: 'Örnek', lastName: 'Alıcı',
    taxId: '11111111111', total: 1, plate: '34ABC123', phone: '5301234567', portalDetails: document }, '1');
  assert.equal(mapped.fields.odenecek_toplam, '21840.00');
  assert.equal(mapped.fields.matrah, '19200.00');
  assert.equal(mapped.fields.kdv_tutari, '2640.00');
  const invoice = fromDatabaseInvoice({ ...mapped.fields, id: '1', portal_detay: JSON.parse(mapped.fields.portal_detay) });
  assert.equal(invoice.total, 546);
  assert.equal(invoice.issueTime, '16:07:29');
  assert.equal(invoice.taxOffice, 'Merkez');
  assert.equal(invoice.addressLine, 'Örnek Sokak 1');
  const payload = toGibDraftPayload(toGibPortalInvoice(invoice));
  assert.equal(payload.paraBirimi, 'EUR');
  assert.equal(payload.dovzTLkur, '40');
  assert.equal(payload.irsaliyeNumarasi, 'IRS-1');
  assert.equal(payload.irsaliyeTarihi, '27/11/2026');
  assert.equal(payload.ulke, 'Almanya');
  assert.equal(payload.toplamIskonto, '20.00');
  assert.equal(payload.malhizmetToplamTutari, '500.00');
  assert.equal(payload.matrah, '480.00');
  assert.equal(payload.odenecekTutar, '546.00');
  assert.equal(payload.malHizmetTable.length, 2);
  assert.equal(payload.malHizmetTable[0].birim, 'HUR');
  assert.equal(payload.malHizmetTable[0].iskontoTutari, '20.00');
  assert.equal(payload.not, 'Birinci satır\nİkinci satır\nPLAKA: 34ABC123\nTELEFON: 05301234567');
});

test('legacy invoices remain readable and hidden addresses are removed from new details', () => {
  const migrated = fromDatabaseInvoice({ id: '2', fatura_tarihi: '2026-11-26', matrah: '100', kdv_tutari: '0', tutar: '100' });
  assert.equal(migrated.invoiceType, 'SATIŞ');
  assert.equal(migrated.portalDetails, undefined);
  assert.equal(invoiceLines(migrated)[0].gross, 100);
  assert.equal(migrated.vatRate, 0);
  const masked = blankClosedFields({ addressLine: 'Örnek Sokak 1', portalDetails: document }, fieldRulesOf({ fields: { adres: { shown: false } } }));
  assert.equal(masked.portalDetails.addressLine, '');
  assert.equal(document.addressLine, 'Örnek Sokak 1');
  assert.ok(validateGibDraft({ invoiceType: 'İADE' }, null).some((message) => message.includes('e-Arşiv Portal üzerinden')));
});

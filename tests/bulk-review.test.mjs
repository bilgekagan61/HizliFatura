import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDraftEdits, draftSummary, filterDrafts, reviewAmount } from '../public/js/bulk-review.js';
import { setParserFirms, revalidateDrafts, validateDraft } from '../public/js/parse.js';
import { DEFAULT_TAX_ID, customerDisplayName } from '../public/js/common.js';

const firm = { id: '1', key: '1', name: 'Örnek Firma', title: 'Örnek Firma AŞ', vkn: '1234567890', taxOffice: 'Örnek' };
setParserFirms([firm]);
const draft = (overrides = {}) => ({
  id: 'row-1', rowNo: 1, selected: true, issuerKey: '1', issueDate: '2026-11-26', customerType: 'person',
  firstName: 'ELİF', lastName: 'ÖRNEK', taxId: DEFAULT_TAX_ID, taxIdConfirmed: true, taxIdProvided: false,
  total: 1585, vatRate: 20, sourceKey: 'original-source-key', raw: 'Kaynak metin', warnings: [], ...overrides,
});

test('amount corrections accept Turkish and decimal forms without turning invalid input into money', () => {
  for (const [input, expected] of [['1.585,50', 1585.5], ['1585,50', 1585.5], ['1585.50', 1585.5], ['1,585.50', 1585.5], ['1.585', 1585], ['1585 TL', 1585]]) {
    assert.equal(reviewAmount(input), expected);
  }
  for (const input of ['-1585', 'abc1585', '', '1.2.3', 'Infinity', '1234,567']) assert.ok(Number.isNaN(reviewAmount(input)));
});

test('name and customer type survive switching from TCKN to VKN and back', () => {
  const company = applyDraftEdits(draft(), { taxId: '1234567890' });
  assert.equal(company.customerType, 'company');
  assert.equal(company.title, 'ELİF ÖRNEK');
  const person = applyDraftEdits(company, { taxId: DEFAULT_TAX_ID });
  assert.equal(person.customerType, 'person');
  assert.equal(customerDisplayName(person), 'ELİF ÖRNEK');
  assert.equal(person.title, '');
});

test('editing requires confirmation for missing ID and keeps invalid phone input visible', () => {
  const next = applyDraftEdits(draft(), { taxId: '', phone: 'abc', total: '-100' });
  assert.equal(next.taxIdConfirmed, false);
  assert.equal(next.phone, 'abc');
  assert.equal(next.totalInput, '-100');
  const warnings = validateDraft(next);
  assert.ok(warnings.some((warning) => warning.includes('11111111111')));
  assert.ok(warnings.includes('Telefon kontrol et'));
  assert.ok(warnings.some((warning) => warning.includes('Tutar')));
  assert.equal(applyDraftEdits(draft(), { taxId: DEFAULT_TAX_ID, taxIdConfirmed: false }).taxIdConfirmed, false);
});

test('corrections clear outdated source warnings while preserving original data and identity', () => {
  const original = draft({ sourceWarnings: ['Zaman damgası kontrol et', 'Telefon kontrol et', 'Başka uyarı'] });
  const next = applyDraftEdits(original, { issueDate: '2026-11-26', phone: '+90 530 123 45 67', total: '2.400,00' });
  assert.deepEqual(next.sourceWarnings, ['Başka uyarı']);
  assert.equal(next.id, original.id);
  assert.equal(next.sourceKey, original.sourceKey);
  assert.equal(next.raw, original.raw);
  assert.equal(next.phone, '5301234567');
  assert.equal(next.net, 2000);
  assert.equal(next.vat, 400);
  assert.equal(original.total, 1585);
});

test('corrected drafts revalidate and duplicate detection runs again', () => {
  const first = draft({ firstName: '', lastName: '', total: 0 });
  revalidateDrafts([first]);
  assert.ok(first.warnings.length > 0);
  const fixed = applyDraftEdits(first, { customerName: 'Elif Örnek', total: '1.585,00' });
  revalidateDrafts([fixed]);
  assert.deepEqual(fixed.warnings, []);
  const duplicate = { ...fixed, id: 'row-2' };
  revalidateDrafts([fixed, duplicate]);
  assert.equal(duplicate.duplicate, true);
  assert.ok(duplicate.warnings.includes('Mükerrer kayıt'));
});

test('filters and selection totals do not include duplicate records as transferable', () => {
  const rows = [draft(), draft({ id: 'review', warnings: ['Eksik alan'] }), draft({ id: 'duplicate', duplicate: true, warnings: ['Mükerrer kayıt'] })];
  assert.deepEqual(draftSummary(rows), { total: 3, ready: 1, review: 1, duplicate: 1, selected: 2 });
  assert.equal(filterDrafts(rows, 'ready')[0].id, 'row-1');
  assert.equal(filterDrafts(rows, 'review')[0].id, 'review');
  assert.equal(filterDrafts(rows, 'duplicate')[0].id, 'duplicate');
  assert.equal(filterDrafts(rows, 'all').length, 3);
});

test('unknown issuers, impossible dates and nonpositive totals require review', () => {
  for (const patch of [{ issuerKey: 'missing' }, { issueDate: '2026-02-31' }, { total: -100 }, { total: Infinity }]) {
    assert.ok(validateDraft(draft(patch)).length > 0);
  }
});

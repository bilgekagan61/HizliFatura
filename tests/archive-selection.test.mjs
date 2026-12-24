// Arşivde filtre ve fatura seçimlerinin tutarlı kalmasını sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveSelection } from '../public/js/archive-selection.js';

const filters = new URLSearchParams('baslangic=2026-12-01&bitis=2026-12-13&firmaId=1&durum=hazir&q=deniz');
const invoices = [{ id: '1' }, { id: '2' }];

for (const key of filters.keys()) {
  test(`archive clears selection while filter ${key} changes`, () => {
    const next = new URLSearchParams(filters);
    next.delete(key);
    const result = archiveSelection(invoices, new Set(['1', '2']), filters, next);
    assert.deepEqual(result, { pending: true, selected: [] });
  });
}

test('clearing both dates blocks actions on the previous results', () => {
  const next = new URLSearchParams(filters);
  next.delete('baslangic');
  next.delete('bitis');
  assert.deepEqual(archiveSelection(invoices, new Set(['1']), filters, next).selected, []);
});

test('same filters keep only visible selections and exclude a pinned preview', () => {
  const ids = new Set(['1', 'preview']);
  const result = archiveSelection(invoices, ids, filters, new URLSearchParams(filters));
  assert.deepEqual(result, { pending: false, selected: [invoices[0]] });
  assert.deepEqual(archiveSelection([], ids, filters, filters).selected, []);
});

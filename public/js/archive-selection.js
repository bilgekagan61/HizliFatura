export function archiveSelection(invoices, selectedIds, appliedFilters, currentFilters) {
  const pending = appliedFilters.toString() !== currentFilters.toString();
  const selected = pending ? [] : invoices.filter(({ id }) => selectedIds.has(id));
  return { pending, selected };
}

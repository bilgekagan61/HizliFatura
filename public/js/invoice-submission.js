// Keep one request in flight and reuse a draft's request key after a failed POST.
export function createInvoiceSubmission({ request, makeRecord }) {
  let running = false;
  let pending = null;
  let pendingKey = '';
  return async (draft, existing = null) => {
    if (running) return { ignored: true };
    running = true;
    try {
      if (existing) {
        const result = await request(`/api/faturalar/${existing.id}`, {
          method: 'PUT', body: JSON.stringify({ ...existing, ...draft }),
        });
        return { invoice: result.invoice, updated: true };
      }
      const key = JSON.stringify(draft);
      if (!pending || key !== pendingKey) {
        const result = await request('/api/faturalar');
        pending = makeRecord(draft, result.invoices || []);
        pendingKey = key;
      }
      const result = await request('/api/faturalar', { method: 'POST', body: JSON.stringify({ invoices: [pending] }) });
      pending = null;
      pendingKey = '';
      return { invoice: result.invoices?.[0], updated: false };
    } finally {
      running = false;
    }
  };
}

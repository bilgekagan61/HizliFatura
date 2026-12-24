// Fatura kaydetme sırasında tekrarlanan istekleri ve sunucudan gelen kayıt sonucunu yönetir.
const unconfirmed = 'Fatura kaydı doğrulanamadı. Tekrar kaydetmeden önce Faturalar ekranını kontrol edin.';

function hasInvoiceId(invoice) {
  return /^[1-9]\d*$/.test(String(invoice?.id ?? ''));
}

export function confirmedInvoices(result, records) {
  const saved = result?.invoices;
  if (!Array.isArray(saved) || saved.length !== records.length ||
      !saved.every((item, index) => hasInvoiceId(item) && item.uuid && item.uuid === records[index].uuid)) {
    throw new Error(unconfirmed);
  }
  return saved;
}

// Aynı anda tek kayıt isteği gönder ve başarısız POST sonrasında taslağın istek anahtarını koru.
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
        if (!hasInvoiceId(result?.invoice) || String(result.invoice.id) !== String(existing.id)) {
          throw new Error(unconfirmed);
        }
        return { invoice: result.invoice, updated: true };
      }
      const key = JSON.stringify(draft);
      if (!pending || key !== pendingKey) {
        const result = await request('/api/faturalar');
        if (!Array.isArray(result?.invoices)) throw new Error('Fatura listesi alınamadı. Lütfen tekrar deneyin.');
        pending = makeRecord(draft, result.invoices);
        pendingKey = key;
      }
      const result = await request('/api/faturalar', { method: 'POST', body: JSON.stringify({ invoices: [pending] }) });
      const [invoice] = confirmedInvoices(result, [pending]);
      pending = null;
      pendingKey = '';
      return { invoice, updated: false };
    } finally {
      running = false;
    }
  };
}

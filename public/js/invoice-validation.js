// Fatura uyarılarını ilgili form alanlarıyla eşleştirir.
export function fieldsForInvoiceWarning(message) {
  const text = String(message).toLocaleLowerCase('tr-TR');
  if (text.includes('kesen firma')) {
    if (text.includes('vkn')) return ['issuerVkn'];
    if (text.includes('vergi dairesi')) return ['issuerTaxOffice'];
    return ['issuerName'];
  }
  if (text.includes('firma bulunamadı')) return ['issuerKey'];
  if (text.includes('tarih')) return ['issueDate'];
  if (text.includes('ad soyad')) return ['firstName', 'lastName'];
  if (text.includes('unvan')) return ['title'];
  if (text.includes('tc') || text.includes('vkn')) return ['taxId'];
  if (text.includes('fiyat') || text.includes('tutar')) return ['total'];
  if (text.includes('telefon')) return ['phone'];
  if (text.includes('plaka')) return ['plate'];
  if (text.includes('adres')) return ['city', 'district'];
  if (text.includes('hizmet')) return ['serviceName'];
  if (text.includes('satış kanal')) return ['salesChannel'];
  return [];
}

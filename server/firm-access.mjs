// Firma ve fatura sorgularını oturumdaki kullanıcının erişim kapsamıyla sınırlar.
// Kullanıcı ile firma arasındaki bağlantı üzerinden SQL erişim koşulu üretir.
export function firmAccess(column, userParam) {
  return `${column} IN (SELECT firma_id FROM firma_kullanici WHERE kullanici_id = ${userParam})`;
}

// Bağlı firmaların faturalarına veya kullanıcının oluşturduğu firmasız taslaklara erişim verir.
export function invoiceAccess(userParam) {
  return `(
    ${firmAccess("f.kesen_firma_id", userParam)}
    OR (f.kesen_firma_id IS NULL AND f.olusturan_kullanici_id = ${userParam})
  )`;
}

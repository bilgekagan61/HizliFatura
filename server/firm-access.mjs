export function firmAccess(column, userParam) {
  return `${column} IN (SELECT firma_id FROM firma_kullanici WHERE kullanici_id = ${userParam})`;
}

export function invoiceAccess(userParam) {
  return `(
    ${firmAccess("f.kesen_firma_id", userParam)}
    OR (f.kesen_firma_id IS NULL AND f.olusturan_kullanici_id = ${userParam})
  )`;
}

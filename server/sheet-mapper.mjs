// Kopyalanan tablo verilerini düzenlenebilir sütunlara ve fatura kayıtlarına dönüştürür.
export const SHEET_FIELDS = {
  timestamp: "Fatura tarihi / zaman damgası", plate: "Plaka", city: "Şehir", district: "İlçe",
  firstName: "Alıcı adı", lastName: "Alıcı soyadı", phone: "Telefon numarası",
  taxId: "TC/VKN", total: "Tutar", issuer: "Kesen firma", title: "Alıcı firma unvanı", note: "Fatura notu",
};

export const REQUIRED_SHEET_FIELDS = ["timestamp", "taxId", "total", "issuer"];

const FULL_SHEET_HEADERS = [
  "Zaman damgası", "PERSONEL ADI", "RUHSAT SERİ NO", "PLAKA", "ŞEHİR", "TARİH", "SAAT", "İSTASYON",
  "ÇAĞRI KANALI", "ÖDEME YAPAN KİŞİ ADI", "ÖDEME YAPAN KİŞİ SOY ADI", "RANDEVUYA GİDECEK KİŞİ ADI SOY ADI",
  "TELEFON NUMARASI", "TC KİMLİK NO", "TUTAR", "MAİL ADRESİ", "SATIŞ KANALI", "MUAYENE TÜRÜ",
];

const HEADER_ALIASES = new Map([
  ["ZAMAN DAMGASI", "timestamp"],
  ["FATURA TARIHI", "timestamp"],
  ["FATURA TARIHI ZAMAN DAMGASI", "timestamp"],
  ["PLAKA", "plate"],
  ["PLAKA NO", "plate"],
  ["PLAKA NUMARASI", "plate"],
  ["ARAC PLAKA", "plate"],
  ["ARAC PLAKASI", "plate"],
  ["ARAC PLAKA NO", "plate"],
  ["SEHIR", "city"],
  ["IL", "city"],
  ["ISTASYON", "district"],
  ["ILCE", "district"],
  ["ISTASYON ILCE", "district"],
  ["ODEME YAPAN KISI ADI", "firstName"],
  ["AD", "firstName"],
  ["ALICI ADI", "firstName"],
  ["ODEME YAPAN KISI SOY ADI", "lastName"],
  ["ODEME YAPAN KISI SOYADI", "lastName"],
  ["SOYAD", "lastName"],
  ["ALICI SOY ADI", "lastName"],
  ["ALICI SOYADI", "lastName"],
  ["TELEFON NUMARASI", "phone"],
  ["TELEFON", "phone"],
  ["TC KIMLIK NO", "taxId"],
  ["TC KIMLIK NUMARASI", "taxId"],
  ["TC VKN", "taxId"],
  ["VKN TCKN", "taxId"],
  ["TCKN VKN", "taxId"],
  ["VKN", "taxId"],
  ["TCKN", "taxId"],
  ["TUTAR", "total"],
  ["SATIS KANALI", "issuer"],
  ["SATIS KANALI KESEN FIRMA", "issuer"],
  ["KESEN FIRMA", "issuer"],
  ["ALICI FIRMA UNVANI", "title"],
  ["ALICI UNVANI", "title"],
  ["UNVAN", "title"],
  ["FATURA NOTU", "note"],
  ["FATURA ACIKLAMASI", "note"],
]);

// Başlık satırını bulur ve yapıştırılan tabloyu düzenlenebilir sütunlara dönüştürür.
export function prepareSheetGrid(values, headerMode = "auto") {
  const headerIndex = headerMode === "first" ? 0 : headerMode === "data" ? -1 : findHeaderRow(values);
  const rows = values.slice(headerIndex + 1);
  const headers = values[headerIndex] || [];
  const width = rows.reduce((max, row) => Math.max(max, row.length), headers.length);
  const defaultHeaders = width >= FULL_SHEET_HEADERS.length ? FULL_SHEET_HEADERS : Object.values(SHEET_FIELDS);
  const labels = headerIndex >= 0 ? headers : defaultHeaders;
  const mapping = mapHeaders(labels);
  const fieldsByIndex = Object.fromEntries(Object.entries(mapping).map(([field, index]) => [index, field]));
  const columns = Array.from({ length: width || defaultHeaders.length }, (_, index) => ({
    label: String(labels[index] ?? "").trim() || `Sütun ${index + 1}`,
    field: fieldsByIndex[index] || "",
  }));
  for (const field of REQUIRED_SHEET_FIELDS) {
    if (!columns.some((column) => column.field === field)) columns.push({ label: SHEET_FIELDS[field], field });
  }
  return { columns, rows, firstDataRow: headerIndex + 2, hasHeader: headerIndex >= 0 };
}

// Sütun başlığını ve her satırdaki karşılık gelen hücreyi birlikte taşır.
export function moveSheetGridColumn(grid, from, to) {
  if (!grid.columns[from] || !grid.columns[to] || from === to) return;
  grid.columns.splice(to, 0, ...grid.columns.splice(from, 1));
  grid.rows.forEach((row) => {
    // Sonunda boş hücre bulunan satırlarda sütunların özgün konumlarını koru.
    if (row.length <= Math.max(from, to)) row.length = Math.max(from, to) + 1;
    row.splice(to, 0, ...row.splice(from, 1));
  });
}

// Seçilen sütun ve hücrelerini kaldırır. Zorunlu alanların sütunları silinemez.
export function removeSheetGridColumn(grid, index) {
  if (!grid.columns[index] || REQUIRED_SHEET_FIELDS.includes(grid.columns[index].field)) return false;
  grid.columns.splice(index, 1);
  grid.rows.forEach((row) => row.splice(index, 1));
  return true;
}

export function mapSheetGridColumn(grid, index, field) {
  const column = grid.columns[index];
  if (!column || column.field === field) return true;
  const other = field ? grid.columns.find((item) => item.field === field) : undefined;
  if (REQUIRED_SHEET_FIELDS.includes(column.field) && !other) return false;
  if (other) other.field = column.field;
  column.field = field;
  return true;
}

// Zorunlu sütun eşlemelerini ve zaman damgalarını kontrol ederek kayıtları çıkarır.
export function mapEditedSheetRows(grid, { defaultTaxId = "11111111111" } = {}) {
  const columns = {};
  grid.columns.forEach(({ field }, index) => {
    if (!Object.hasOwn(SHEET_FIELDS, field)) return;
    if (Object.hasOwn(columns, field)) throw new Error(`“${SHEET_FIELDS[field]}” alanını yalnızca bir sütuna eşleyin.`);
    columns[field] = index;
  });
  const missing = REQUIRED_SHEET_FIELDS.filter((field) => !Object.hasOwn(columns, field));
  if (missing.length) throw new Error(`Zorunlu fatura sütunlarını eşleyin: ${missing.map((field) => SHEET_FIELDS[field]).join(", ")}.`);
  const rows = mapRows(grid.rows, columns, grid.firstDataRow, defaultTaxId);
  const invalid = rows.filter((row) => !row.issueDate);
  if (invalid.length) {
    const numbers = invalid.slice(0, 8).map((row) => row.sourceRow).join(", ");
    const remainder = invalid.length > 8 ? ` ve ${invalid.length - 8} satır daha` : "";
    throw new Error(`Zaman damgası boş veya geçersiz. Satır ${numbers}${remainder}. Tarihleri düzeltip yeniden çözümleyin.`);
  }
  return rows;
}

// Her dolu satırı fatura alanlarına dönüştürür, boş TC/VKN için varsayılan değeri kullanır.
function mapRows(rows, columns, firstDataRow, defaultTaxId) {
  return rows.flatMap((row, offset) => {
    const rowNumber = firstDataRow + offset;
    const value = (field) => cleanCell(row[columns[field]]);
    const timestamp = value("timestamp");
    const firstName = upper(value("firstName"));
    const lastName = upper(value("lastName"));
    const title = upper(value("title"));
    const city = upper(value("city"));
    const district = upper(value("district"));
    const issuer = upper(value("issuer"));
    const rawPlate = value("plate");
    const rawPhone = value("phone");
    const rawTaxId = value("taxId");
    const rawTotal = value("total");

    if (![timestamp, firstName, lastName, title, city, district, issuer, rawPlate, rawPhone, rawTaxId, rawTotal].some(Boolean)) return [];

    const taxDigits = digits(rawTaxId);
    const phoneDigits = digits(rawPhone);
    const plate = normalizePlate(rawPlate);
    const phone = normalizePhone(phoneDigits);
    const issueDate = parseTurkishDate(timestamp);
    const total = parseAmount(rawTotal);
    const sourceWarnings = [];

    if (timestamp && !issueDate) sourceWarnings.push("Zaman damgası kontrol et");
    if (rawPhone && !phone) sourceWarnings.push("Telefon kontrol et");

    return [{
      sourceType: "sheet-paste",
      sourceKey: `SHEET_PASTE:${rowNumber}:${issueDate}:${issuer}:${plate}:${title || `${firstName}:${lastName}`}:${taxDigits}:${total}`,
      sourceRow: rowNumber,
      timestamp,
      issueDate,
      issuer,
      firstName,
      lastName,
      title,
      city,
      district,
      plate,
      phone: phone || phoneDigits,
      note: value("note") ? String(row[columns.note]).replace(/\r\n?/g, "\n").trim().slice(0, 2000) : "",
      taxId: rawTaxId ? taxDigits || rawTaxId : defaultTaxId,
      taxIdProvided: Boolean(rawTaxId),
      taxIdConfirmed: !rawTaxId,
      total,
      sourceWarnings,
    }];
  });
}

// Panodaki sekme ve satır ayrımlı tablo metnini hücre dizisine ayrıştırır.
export function parseSheetClipboard(value) {
  const text = String(value || "").replace(/^\uFEFF/, "");
  if (!text.trim()) return [];
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delimiter = firstLine.includes("\t") ? "\t" : firstLine.includes(";") ? ";" : ",";
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const next = text[index + 1];
    if (character === '"') {
      if (quoted && next === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (!quoted && character === delimiter) {
      row.push(cell);
      cell = "";
      continue;
    }
    if (!quoted && (character === "\n" || character === "\r")) {
      if (character === "\r" && next === "\n") index += 1;
      row.push(cell);
      if (row.some((item) => String(item).trim())) rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    cell += character;
  }

  row.push(cell);
  if (row.some((item) => String(item).trim())) rows.push(row);
  return rows;
}

export function normalizeHeader(value) {
  return String(value || "")
    .toLocaleUpperCase("tr-TR")
    .replace(/İ/g, "I")
    .replace(/Ğ/g, "G")
    .replace(/Ü/g, "U")
    .replace(/Ş/g, "S")
    .replace(/Ö/g, "O")
    .replace(/Ç/g, "C")
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Zaman damgasından geçerli fatura tarihini çıkarır.
export function parseTurkishDate(value) {
  const text = String(value || "").trim();
  const local = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?=\s|$)/);
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})(?=[T\s]|$)/);
  if (!local && !iso) return "";
  const [day, month, year] = local ? local.slice(1) : [iso[3], iso[2], iso[1]];
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) return "";
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

// Türkçe sayı biçimini fatura tutarı olarak kullanılabilir sayıya dönüştürür.
export function parseAmount(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (/[-−(]/.test(String(value || ""))) return 0;
  const clean = String(value || "").replace(/[^\d.,]/g, "");
  if (!clean) return 0;
  const lastComma = clean.lastIndexOf(",");
  const lastDot = clean.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    const decimal = lastComma > lastDot ? "," : ".";
    const thousands = decimal === "," ? "." : ",";
    return Number(clean.replaceAll(thousands, "").replace(decimal, ".")) || 0;
  }
  const separator = lastComma >= 0 ? "," : lastDot >= 0 ? "." : "";
  if (!separator) return Number(clean) || 0;
  const parts = clean.split(separator);
  const thousands = parts.length > 2 || (parts.length === 2 && parts[1].length === 3);
  return Number(thousands ? parts.join("") : `${parts[0]}.${parts[1] || "0"}`) || 0;
}

function findHeaderRow(rows) {
  return rows.slice(0, 20).findIndex((row) => {
    const fields = Object.keys(mapHeaders(row));
    return (fields.includes("timestamp") && fields.length >= 2)
      || fields.length >= 5;
  });
}

function mapHeaders(row) {
  const columns = {};
  (Array.isArray(row) ? row : []).forEach((cell, index) => {
    const header = normalizeHeader(cell);
    const field = HEADER_ALIASES.get(header);
    if (field && (columns[field] === undefined || header === "ZAMAN DAMGASI")) columns[field] = index;
  });
  return columns;
}

function cleanCell(value) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return /^(?:-|—|–|YOK|BOS|BOŞ)$/i.test(text) ? "" : text;
}

function upper(value) {
  return String(value || "").toLocaleUpperCase("tr-TR").replace(/\s+/g, " ").trim();
}

function digits(value) {
  return String(value || "").replace(/\D/g, "");
}

function normalizePlate(value) {
  const text = upper(value).replace(/^(?:ARAÇ\s+)?PLAKA(?:SI|\s+(?:NO|NUMARASI))?\s*:\s*/, "");
  const compact = text.replace(/[^0-9A-ZÇĞİÖŞÜ]/g, "");
  return /^(?:0?[1-9]|[1-7][0-9]|8[01])[A-ZÇĞİÖŞÜ]{1,3}\d{2,4}$/.test(compact) ? compact : text;
}

function normalizePhone(value) {
  let phone = String(value || "");
  if (phone.startsWith("90") && phone.length === 12) phone = phone.slice(2);
  if (phone.startsWith("0") && phone.length === 11) phone = phone.slice(1);
  return /^5\d{9}$/.test(phone) ? phone : "";
}

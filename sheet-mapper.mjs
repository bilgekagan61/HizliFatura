const REQUIRED_HEADERS = ["timestamp", "firstName", "lastName", "city", "district", "total", "issuer"];

const HEADER_ALIASES = new Map([
  ["ZAMAN DAMGASI", "timestamp"],
  ["PLAKA", "plate"],
  ["SEHIR", "city"],
  ["ISTASYON", "district"],
  ["ODEME YAPAN KISI ADI", "firstName"],
  ["ODEME YAPAN KISI SOY ADI", "lastName"],
  ["ODEME YAPAN KISI SOYADI", "lastName"],
  ["TELEFON NUMARASI", "phone"],
  ["TC KIMLIK NO", "taxId"],
  ["TC KIMLIK NUMARASI", "taxId"],
  ["TUTAR", "total"],
  ["SATIS KANALI", "issuer"],
]);

export function mapGoogleSheetRows(values, options = {}) {
  const rows = Array.isArray(values) ? values : [];
  const headerIndex = findHeaderRow(rows);
  if (headerIndex < 0) throw new Error("Google Sheets sütun başlıkları bulunamadı.");

  const columns = mapHeaders(rows[headerIndex]);
  const missing = REQUIRED_HEADERS.filter((field) => columns[field] === undefined);
  if (missing.length) {
    throw new Error(`Eksik Google Sheets sütunları: ${missing.map(headerLabel).join(", ")}`);
  }

  const spreadsheetId = String(options.spreadsheetId || "").trim();
  const sheetRange = String(options.range || "A:R").trim();
  const defaultTaxId = String(options.defaultTaxId || "11111111111");
  const sourceType = String(options.sourceType || "google-sheets");
  const sourceKeyPrefix = String(options.sourceKeyPrefix || `${sourceType}:${spreadsheetId || "PASTE"}:${sheetRange}`);

  return rows.slice(headerIndex + 1).flatMap((row, offset) => {
    const rowNumber = headerIndex + offset + 2;
    const value = (field) => cleanCell(row[columns[field]]);
    const timestamp = value("timestamp");
    const firstName = upper(value("firstName"));
    const lastName = upper(value("lastName"));
    const city = upper(value("city"));
    const district = upper(value("district"));
    const issuer = upper(value("issuer"));
    const rawPlate = value("plate");
    const rawPhone = value("phone");
    const rawTaxId = value("taxId");
    const rawTotal = value("total");

    if (![timestamp, firstName, lastName, city, district, issuer, rawPlate, rawPhone, rawTaxId, rawTotal].some(Boolean)) return [];

    const taxDigits = digits(rawTaxId);
    const phoneDigits = digits(rawPhone);
    const plate = normalizePlate(rawPlate);
    const phone = normalizePhone(phoneDigits);
    const issueDate = parseTurkishDate(timestamp);
    const total = parseAmount(rawTotal);
    const sourceWarnings = [];

    if (timestamp && !issueDate) sourceWarnings.push("Zaman damgası kontrol et");
    if (rawPlate && !plate) sourceWarnings.push("Plaka kontrol et");
    if (rawPhone && !phone) sourceWarnings.push("Telefon kontrol et");

    return [{
      sourceType,
      sourceKey: `${sourceKeyPrefix}:${rowNumber}:${issueDate}:${issuer}:${plate}:${firstName}:${lastName}:${taxDigits}:${total}`,
      sourceRow: rowNumber,
      timestamp,
      issueDate,
      issuer,
      firstName,
      lastName,
      city,
      district,
      plate,
      phone: phone || phoneDigits,
      taxId: taxDigits || defaultTaxId,
      taxIdProvided: Boolean(taxDigits),
      taxIdConfirmed: !taxDigits,
      total,
      sourceWarnings,
    }];
  });
}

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

export function extractSpreadsheetId(value) {
  const input = String(value || "").trim();
  const urlMatch = input.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch) return urlMatch[1];
  return /^[a-zA-Z0-9-_]{20,}$/.test(input) ? input : "";
}

export function extractSpreadsheetGid(value) {
  const match = String(value || "").match(/[?#&]gid=(\d+)/i);
  return match ? match[1] : "";
}

export function filterGoogleSheetRowsByDate(rows, issueDate) {
  const selectedDate = String(issueDate || "").trim();
  if (!selectedDate) return [];
  return (Array.isArray(rows) ? rows : []).filter((row) => row.issueDate === selectedDate);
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

export function parseTurkishDate(value) {
  const text = String(value || "").trim();
  const match = text.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/);
  if (!match) return "";
  const [, day, month, year] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) return "";
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

export function parseAmount(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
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
    const fields = new Set((Array.isArray(row) ? row : []).map((cell) => HEADER_ALIASES.get(normalizeHeader(cell))).filter(Boolean));
    return REQUIRED_HEADERS.filter((field) => fields.has(field)).length >= 5;
  });
}

function mapHeaders(row) {
  const columns = {};
  (Array.isArray(row) ? row : []).forEach((cell, index) => {
    const field = HEADER_ALIASES.get(normalizeHeader(cell));
    if (field && columns[field] === undefined) columns[field] = index;
  });
  return columns;
}

function headerLabel(field) {
  return ({
    timestamp: "Zaman damgası",
    firstName: "Ödeme yapan kişi adı",
    lastName: "Ödeme yapan kişi soy adı",
    city: "Şehir",
    district: "İstasyon",
    total: "Tutar",
    issuer: "Satış kanalı",
  })[field] || field;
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
  const plate = upper(value).replace(/[^0-9A-ZÇĞİÖŞÜ]/g, "");
  return /^(?:0?[1-9]|[1-7][0-9]|8[01])[A-ZÇĞİÖŞÜ]{1,3}\d{2,4}$/.test(plate) ? plate : "";
}

function normalizePhone(value) {
  let phone = String(value || "");
  if (phone.startsWith("90") && phone.length === 12) phone = phone.slice(2);
  if (phone.startsWith("0") && phone.length === 11) phone = phone.slice(1);
  return /^5\d{9}$/.test(phone) ? phone : "";
}

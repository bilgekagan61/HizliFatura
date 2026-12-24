// API ile veritabanı arasındaki firma, fatura, durum ve uyarı alanlarını dönüştürür.
import { randomUUID } from "node:crypto";
import { invoiceEditRestriction, invoiceNote, readInvoiceNote, roundAmount, UNITS, validatePortalDetails } from '../public/js/invoice-details.js';

const STATUS_TO_CODE = {
  "Hazır": "hazir",
  "Kontrol": "kontrol",
  "GİB Kontrol": "gib_kontrol",
  "GİB Test Taslağı": "gib_test_taslagi",
  "GİB Taslağı": "gib_taslagi",
  "Resmi Kesildi": "resmi_kesildi",
};

const CODE_TO_STATUS = Object.fromEntries(Object.entries(STATUS_TO_CODE).map(([label, code]) => [code, label]));

export function isInvoiceStatusCode(code) {
  return Object.hasOwn(CODE_TO_STATUS, code);
}

export function editRestrictionForCode(code) {
  return invoiceEditRestriction(CODE_TO_STATUS[code]);
}

function trimmed(value) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text || null;
}

function digits(value) {
  return String(value ?? "").replace(/\D/g, "");
}

function money(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  return number.toFixed(2);
}

function positiveMoney(value) {
  const amount = money(value);
  return amount && Number(amount) > 0 ? amount : null;
}

export function isInvoiceDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function asDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${value.getFullYear()}-${month}-${day}`;
  }
  const text = String(value ?? "").trim().slice(0, 10);
  return isInvoiceDate(text) ? text : null;
}

function invoiceIssueDate(value) {
  if (value == null || value === "") return asDate(new Date());
  const issueDate = value instanceof Date ? asDate(value) : value;
  if (!isInvoiceDate(issueDate)) {
    throw Object.assign(new Error("Fatura tarihi geçersiz."), { statusCode: 400 });
  }
  return issueDate;
}

export function localInvoiceNumber(id, date) {
  return `YRL${asDate(date)?.slice(0, 4) || new Date().getFullYear()}${String(id).padStart(9, "0")}`;
}

export function sourceCode(invoice) {
  const type = String(invoice?.sourceType || "");
  if (type.includes("csv")) return "csv";
  if (type.includes("sheet")) return "yapistir";
  if (trimmed(invoice?.raw)) return "mesaj";
  return "manuel";
}

function warningField(message) {
  const text = String(message).toLocaleLowerCase("tr-TR");
  if (text.includes("tarih")) return "fatura_tarihi";
  if (text.includes("unvan") && text.includes("kesen")) return "kesen_firma";
  if (text.includes("vergi dairesi") && text.includes("kesen")) return "kesen_firma";
  if (text.includes("firma")) return "kesen_firma";
  if (text.includes("unvan")) return "alici_unvan";
  if (text.includes("ad soyad") || text.includes("alıcı") || text.includes("ad/")) return "alici_ad_soyad";
  if (text.includes("tc") || text.includes("vkn")) return "tc_vkn";
  if (text.includes("plaka")) return "plaka";
  if (text.includes("telefon")) return "telefon";
  if (text.includes("fiyat") || text.includes("tutar")) return "tutar";
  if (text.includes("adres") || text.includes("şehir") || text.includes("ilçe")) return "adres";
  if (text.includes("hizmet")) return "hizmet";
  if (text.includes("satış kanal") || text.includes("satis kanal")) return "satis_kanali";
  return "satir";
}

export function mapWarnings(messages) {
  const seen = new Set();
  const warnings = [];
  for (const message of messages || []) {
    const text = trimmed(message);
    if (!text) continue;
    const field = warningField(text);
    if (seen.has(field)) continue;
    seen.add(field);
    const suspicious = /kontrol|mükerrer|şüphe/i.test(text);
    warnings.push({ alan_adi: field, uyari_turu: suspicious ? "supheli" : "eksik", mesaj: text.slice(0, 300) });
  }
  return warnings;
}

// Firma adı ve VKN gibi alanları kontrol ederek veritabanı için normalleştirir.
export function validateFirmInput(input) {
  for (const field of ["name", "title", "taxOffice", "address", "vkn"]) {
    const value = input?.[field];
    if (value != null && (typeof value !== "string" || value.includes("\0"))) {
      return { error: "Firma bilgileri geçerli metin alanlarından oluşmalıdır." };
    }
  }
  const name = trimmed(input?.name);
  const title = trimmed(input?.title);
  const taxOffice = trimmed(input?.taxOffice);
  const vkn = input?.vkn?.trim() || "";
  const address = trimmed(input?.address);
  if (!name) return { error: "Kısa ad zorunlu." };
  if (!title) return { error: "Resmî ünvan zorunlu." };
  if (!/^\d{10}$/.test(vkn)) return { error: "VKN 10 haneli olmalıdır." };
  if (!taxOffice) return { error: "Vergi dairesi zorunlu." };
  return { name, title, vkn, taxOffice, address };
}

// Gelen taslağı veritabanı sütunlarına dönüştürür ve geçersiz alanları uyarı olarak işaretler.
export function toDatabaseInvoice(invoice, firmId) {
  let portalDetails = null;
  if (invoice?.portalDetails != null) {
    const { details, issues } = validatePortalDetails(invoice.portalDetails);
    if (issues.length) throw Object.assign(new Error(issues[0].message), { statusCode: 400 });
    portalDetails = details;
  }
  const customerType = invoice?.customerType === "company" ? "firma" : "kisi";
  const taxDigits = digits(invoice?.taxId);
  const tcVkn = customerType === "kisi" && /^\d{11}$/.test(taxDigits)
    ? taxDigits
    : customerType === "firma" && /^\d{10}$/.test(taxDigits)
      ? taxDigits
      : null;
  const personName = trimmed([invoice?.firstName, invoice?.lastName].filter(Boolean).join(" "));
  const title = trimmed(invoice?.title);
  const rate = portalDetails?.currencyRate || 1;
  const grossInLira = portalDetails ? roundAmount(portalDetails.totals.gross * rate) : null;
  const netInLira = portalDetails ? roundAmount(portalDetails.totals.net * rate) : null;
  if (portalDetails && (!(grossInLira > 0) || grossInLira > 1e12)) {
    throw Object.assign(new Error('Faturanın TL karşılığı izin verilen tutar aralığında olmalıdır.'), { statusCode: 400 });
  }
  const amount = positiveMoney(portalDetails ? grossInLira : invoice?.total);
  const complete = Boolean(firmId)
    && Boolean(tcVkn)
    && Boolean(amount)
    && (customerType === "kisi" ? Boolean(personName) : Boolean(title));
  const clientWarnings = Array.isArray(invoice?.warnings) ? invoice.warnings : [];
  const durum = complete && clientWarnings.length === 0 ? "hazir" : "kontrol";
  const issueDate = invoiceIssueDate(invoice?.issueDate);
  const requestKey = trimmed(invoice?.uuid) || trimmed(invoice?.id) || randomUUID();
  const note = invoiceNote(invoice || {});
  const references = readInvoiceNote(note);
  return {
    kaynak: firmId ? sourceCode(invoice) : "manuel",
    durum,
    fields: {
      kesen_firma_id: firmId || null,
      durum_kod: durum,
      fatura_tarihi: issueDate,
      belge_turu: durum === "hazir" ? "e_arsiv" : null,
      alici_turu: (personName || title || tcVkn) ? customerType : null,
      alici_ad_soyad: customerType === "kisi" ? personName : null,
      alici_unvan: customerType === "firma" ? title : null,
      tc_vkn: tcVkn,
      adres: trimmed(portalDetails?.addressLine || invoice?.addressLine || (invoice?.district && invoice?.city ? `${invoice.district} / ${invoice.city}` : '')),
      sehir: trimmed(invoice?.city),
      ilce: trimmed(invoice?.district),
      plaka: trimmed(references.plate),
      telefon: trimmed(references.phone),
      satis_kanali: trimmed(invoice?.salesChannel),
      hizmet: trimmed(portalDetails?.items?.[0]?.name || invoice?.serviceName),
      tutar: amount,
      matrah: positiveMoney(portalDetails ? netInLira : invoice?.net),
      kdv_tutari: money(portalDetails ? roundAmount(grossInLira - netInLira) : invoice?.vat),
      odenecek_toplam: amount,
      portal_detay: portalDetails ? JSON.stringify(portalDetails) : null,
      fatura_notu: note || null,
      mukerrer_anahtari: clientWarnings.some((warning) => /mükerrer/i.test(warning)) ? requestKey : null,
      istek_anahtari: requestKey,
    },
    warnings: mapWarnings(clientWarnings),
  };
}

function numberValue(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

export function fromDatabaseFirm(row) {
  return {
    id: String(row.id),
    key: String(row.id),
    name: row.kisa_ad,
    title: row.resmi_unvan,
    vkn: row.vkn,
    taxOffice: row.vergi_dairesi,
    address: row.adres || "",
    fields: row.fields,
  };
}

const sourceByCode = {
  manuel: "",
  mesaj: "message",
  yapistir: "sheet-paste",
  csv: "csv",
  google_sheets: "google-link", // Bağlantıyla veri alma özelliği kaldırılmadan önce oluşturulan aktarım geçmişi.
};

export function sourceTypeFromCode(code) {
  return sourceByCode[code] || "";
}

// Veritabanındaki fatura satırını istemcinin kullandığı fatura nesnesine dönüştürür.
export function fromDatabaseInvoice(row) {
  let warningRows = row.uyarilar;
  if (typeof warningRows === "string") {
    try {
      warningRows = JSON.parse(warningRows);
    } catch {
      warningRows = [];
    }
  }
  const warnings = Array.isArray(warningRows) ? warningRows.map((item) => item?.mesaj).filter(Boolean) : [];
  const customerType = row.alici_turu === "firma" ? "company" : "person";
  const nameParts = String(row.alici_ad_soyad || "").split(/\s+/).filter(Boolean);
  const portalDetails = row.portal_detay || null;
  const firstLine = portalDetails?.items?.[0];
  const gross = portalDetails?.totals?.gross ?? numberValue(row.odenecek_toplam ?? row.tutar);
  const net = portalDetails?.totals?.net ?? (numberValue(row.matrah) || gross);
  const vat = portalDetails?.totals?.vat ?? numberValue(row.kdv_tutari);
  const issueDate = asDate(row.fatura_tarihi) || "";
  const id = String(row.id);
  return {
    id,
    issuerKey: row.kesen_firma_id ? String(row.kesen_firma_id) : "",
    issuerName: row.resmi_unvan || row.kisa_ad || "",
    issuerVkn: row.firma_vkn || "",
    issuerTaxOffice: row.vergi_dairesi || "",
    issuerAddress: row.firma_adres || "",
    status: CODE_TO_STATUS[row.durum_kod] || "Kontrol",
    issueDate,
    issueTime: portalDetails?.issueTime || "00:00:00",
    invoiceType: portalDetails?.invoiceType || "SATIŞ",
    customerType,
    taxId: row.tc_vkn || "",
    taxIdProvided: Boolean(row.tc_vkn),
    taxIdConfirmed: Boolean(row.tc_vkn),
    title: row.alici_unvan || "",
    firstName: customerType === "person" ? (nameParts.length > 1 ? nameParts.slice(0, -1).join(" ") : nameParts[0] || "") : "",
    lastName: customerType === "person" && nameParts.length > 1 ? nameParts.at(-1) : "",
    taxOffice: portalDetails?.taxOffice || "",
    addressLine: portalDetails?.addressLine ?? row.adres ?? "",
    city: row.sehir || "",
    district: row.ilce || "",
    addressDetected: Boolean(row.sehir && row.ilce),
    serviceName: row.hizmet || "",
    quantity: firstLine?.quantity || 1,
    unit: UNITS[firstLine?.unit] || "Adet",
    total: gross,
    net,
    vat,
    vatRate: firstLine?.vatRate ?? (net > 0 && row.kdv_tutari != null ? Math.round((vat / net) * 100) : 20),
    ...(portalDetails ? { portalDetails } : {}),
    plate: row.plaka || "",
    phone: row.telefon || "",
    note: row.fatura_notu ?? undefined,
    salesChannel: row.satis_kanali || "",
    warnings,
    uuid: row.istek_anahtari,
    localNo: localInvoiceNumber(id, issueDate),
    officialNo: row.resmi_belge_no || "",
    gibStatus: row.gib_islem_sonucu || "",
    gibUuid: row.portal_fatura_id || "",
    gibEnvironment: row.gib_ortam === "canli" ? "PROD" : row.gib_ortam === "test" ? "TEST" : "",
    sourceType: sourceTypeFromCode(row.kaynak),
    createdAt: row.olusturulma,
  };
}

export function statusCode(label) {
  return STATUS_TO_CODE[label] || "kontrol";
}

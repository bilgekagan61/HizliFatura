// Firmaya özel fatura alanı kurallarını ve alan uyarılarını uygular.
export const FIELD_CODES = ["plaka", "telefon", "satis_kanali", "hizmet", "adres"];

export const FIELD_LABELS = {
  plaka: "Plaka",
  telefon: "Telefon",
  satis_kanali: "Satış kanalı",
  hizmet: "Hizmet adı",
  adres: "Adres / şehir / ilçe",
};

export const DEFAULT_FIELD_RULES = {
  plaka: { shown: false, required: false },
  telefon: { shown: true, required: false },
  adres: { shown: true, required: false },
  hizmet: { shown: false, required: false },
  satis_kanali: { shown: false, required: false },
};

export function fieldsFromRows(rows) {
  const fields = {};
  for (const row of rows || []) {
    if (!FIELD_CODES.includes(row?.alan_kodu)) continue;
    fields[row.alan_kodu] = {
      shown: Boolean(row.goster),
      required: Boolean(row.zorunlu),
    };
  }
  return fields;
}

export function fieldRulesOf(firm) {
  const source = firm?.fields || {};
  const rules = {};
  for (const code of FIELD_CODES) {
    const row = source[code] || {};
    const shown = row.shown ?? row.goster;
    const required = row.required ?? row.zorunlu;
    const fallback = DEFAULT_FIELD_RULES[code];
    const isShown = shown === undefined ? fallback.shown : Boolean(shown);
    const isRequired = isShown && (required === undefined ? fallback.required : Boolean(required));
    rules[code] = { shown: isShown, required: isRequired };
  }
  return rules;
}

export function isSheetDraft(draft) {
  return draft?.sourceType === "sheet-paste" || draft?.sourceType === "google-link";
}

export function normalizeFieldInput(input) {
  const source = input && typeof input === "object" ? input : {};
  const rules = {};
  for (const code of FIELD_CODES) {
    const row = source[code] || {};
    let shown = Boolean(row.shown ?? row.goster);
    let required = Boolean(row.required ?? row.zorunlu);
    if (required) shown = true;
    if (!shown) required = false;
    rules[code] = { shown, required };
  }
  return rules;
}

function textOf(value) {
  return String(value || "").toLocaleLowerCase("tr-TR");
}

function mentions(message, code) {
  const text = textOf(message);
  if (code === "plaka") return text.includes("plaka");
  if (code === "telefon") return text.includes("telefon");
  if (code === "adres") return text.includes("adres") || text.includes("şehir") || text.includes("ilçe");
  if (code === "hizmet") return text.includes("hizmet");
  if (code === "satis_kanali") return text.includes("satış kanal") || text.includes("satis kanal");
  return false;
}

function hasText(value) {
  return Boolean(String(value ?? "").trim());
}

function phoneLooksInvalid(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (!digits) return hasText(value);
  if (digits.startsWith("90") && digits.length === 12) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length === 11) digits = digits.slice(1);
  return !(digits.length === 10 && digits.startsWith("5"));
}

// Firmanın zorunlu tuttuğu alanlarda eksiklik veya biçim hatası varsa uyarı üretir.
export function sectorWarnings(draft, rules) {
  const active = rules || fieldRulesOf(null);
  const warnings = [];
  for (const message of Array.isArray(draft?.sourceWarnings) ? draft.sourceWarnings : []) {
    const blocked = FIELD_CODES.some((code) => {
      if (!mentions(message, code)) return false;
      if (!active[code].shown) return true;
      if (!active[code].required && !valueOf(draft, code)) return true;
      return false;
    });
    if (!blocked) warnings.push(message);
  }
  if (active.plaka.shown && active.plaka.required && !hasText(draft?.plate)) warnings.push("Plaka bulunamadı");
  if (active.telefon.shown && active.telefon.required && !hasText(draft?.phone)) warnings.push("Telefon bulunamadı");
  else if (active.telefon.shown && hasText(draft?.phone) && phoneLooksInvalid(draft.phone)) warnings.push("Telefon kontrol et");
  if (active.adres.shown && active.adres.required && (!hasText(draft?.city) || !hasText(draft?.district))) warnings.push("Adres bulunamadı");
  if (active.hizmet.shown && active.hizmet.required && !hasText(draft?.serviceName)) warnings.push("Hizmet adı bulunamadı");
  if (active.satis_kanali.shown && active.satis_kanali.required && !hasText(draft?.salesChannel)) warnings.push("Satış kanalı bulunamadı");
  return [...new Set(warnings)];
}

function valueOf(draft, code) {
  if (code === "plaka") return hasText(draft?.plate);
  if (code === "telefon") return hasText(draft?.phone);
  if (code === "adres") return hasText(draft?.city) || hasText(draft?.district);
  if (code === "hizmet") return hasText(draft?.serviceName);
  if (code === "satis_kanali") return hasText(draft?.salesChannel);
  return false;
}

export function blankClosedFields(invoice, rules) {
  const active = rules || fieldRulesOf(null);
  const next = { ...invoice };
  if (!active.adres.shown) {
    next.city = "";
    next.district = "";
    next.addressLine = "";
    if (next.portalDetails) next.portalDetails = { ...next.portalDetails, addressLine: "" };
    next.addressDetected = false;
  }
  if (!active.satis_kanali.shown) next.salesChannel = "";
  return next;
}

// Firmanın alan ayarlarını ve fatura uyarılarını kayıt nesnesine uygular.
export function applyInvoiceFields(invoice, rules) {
  const active = rules || fieldRulesOf(null);
  const next = blankClosedFields(invoice, active);
  const kept = (Array.isArray(next.warnings) ? next.warnings : []).filter((message) => {
    return !FIELD_CODES.some((code) => {
      if (!mentions(message, code)) return false;
      if (!active[code].shown) return true;
      if (!active[code].required && !valueOf(next, code)) return true;
      return false;
    });
  });
  next.warnings = [...new Set([...kept, ...sectorWarnings(next, active)])];
  return next;
}

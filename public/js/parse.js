// Ham metin ve tablo satırlarından fatura alanlarını çıkarır, doğrular ve mükerrer kayıtları belirler.
import {
  DEFAULT_TAX_ID,
  DEFAULT_DISTRICT,
  DEFAULT_VAT_RATE,
  calculateTotals,
  roundMoney,
  currentTime,
  displayUpper,
  normalizeText,
  customerDisplayName,
  isValidTckn,
  isValidVkn,
  issuerDetailsFromDraft,
} from "./common.js";
import { fieldRulesOf, isSheetDraft, sectorWarnings } from "./fields.js";

let firms = [];

export function setParserFirms(nextFirms) {
  firms = Array.isArray(nextFirms) ? nextFirms : [];
}

const provinceAliases = new Map([
  ["ADANA", "ADANA"],
  ["ADIYAMAN", "ADIYAMAN"],
  ["AFYON", "AFYONKARAHİSAR"],
  ["AFYONKARAHISAR", "AFYONKARAHİSAR"],
  ["AFYONKARAHİSAR", "AFYONKARAHİSAR"],
  ["AĞRI", "AĞRI"],
  ["AGRI", "AĞRI"],
  ["AMASYA", "AMASYA"],
  ["ANKARA", "ANKARA"],
  ["ANTALYA", "ANTALYA"],
  ["ARTVİN", "ARTVİN"],
  ["ARTVIN", "ARTVİN"],
  ["AYDIN", "AYDIN"],
  ["BALIKESİR", "BALIKESİR"],
  ["BALIKESIR", "BALIKESİR"],
  ["BİLECİK", "BİLECİK"],
  ["BILECIK", "BİLECİK"],
  ["BİNGÖL", "BİNGÖL"],
  ["BINGOL", "BİNGÖL"],
  ["BİTLİS", "BİTLİS"],
  ["BITLIS", "BİTLİS"],
  ["BOLU", "BOLU"],
  ["BURDUR", "BURDUR"],
  ["BURSA", "BURSA"],
  ["ÇANAKKALE", "ÇANAKKALE"],
  ["CANAKKALE", "ÇANAKKALE"],
  ["ÇANKIRI", "ÇANKIRI"],
  ["CANKIRI", "ÇANKIRI"],
  ["ÇORUM", "ÇORUM"],
  ["CORUM", "ÇORUM"],
  ["DENİZLİ", "DENİZLİ"],
  ["DENIZLI", "DENİZLİ"],
  ["DİYARBAKIR", "DİYARBAKIR"],
  ["DIYARBAKIR", "DİYARBAKIR"],
  ["EDİRNE", "EDİRNE"],
  ["EDIRNE", "EDİRNE"],
  ["ELAZIĞ", "ELAZIĞ"],
  ["ELAZIG", "ELAZIĞ"],
  ["ERZİNCAN", "ERZİNCAN"],
  ["ERZINCAN", "ERZİNCAN"],
  ["ERZURUM", "ERZURUM"],
  ["ESKİŞEHİR", "ESKİŞEHİR"],
  ["ESKISEHIR", "ESKİŞEHİR"],
  ["GAZİANTEP", "GAZİANTEP"],
  ["GAZIANTEP", "GAZİANTEP"],
  ["GİRESUN", "GİRESUN"],
  ["GIRESUN", "GİRESUN"],
  ["GÜMÜŞHANE", "GÜMÜŞHANE"],
  ["GUMUSHANE", "GÜMÜŞHANE"],
  ["HAKKARİ", "HAKKARİ"],
  ["HAKKARI", "HAKKARİ"],
  ["HATAY", "HATAY"],
  ["ISPARTA", "ISPARTA"],
  ["MERSİN", "MERSİN"],
  ["MERSIN", "MERSİN"],
  ["İÇEL", "MERSİN"],
  ["ICEL", "MERSİN"],
  ["İSTANBUL", "İSTANBUL"],
  ["ISTANBUL", "İSTANBUL"],
  ["İST", "İSTANBUL"],
  ["IST", "İSTANBUL"],
  ["İST.", "İSTANBUL"],
  ["IST.", "İSTANBUL"],
  ["İZMİR", "İZMİR"],
  ["IZMIR", "İZMİR"],
  ["KARS", "KARS"],
  ["KASTAMONU", "KASTAMONU"],
  ["KAYSERİ", "KAYSERİ"],
  ["KAYSERI", "KAYSERİ"],
  ["KIRKLARELİ", "KIRKLARELİ"],
  ["KIRKLARELI", "KIRKLARELİ"],
  ["KIRŞEHİR", "KIRŞEHİR"],
  ["KIRSEHIR", "KIRŞEHİR"],
  ["KOCAELİ", "KOCAELİ"],
  ["KOCAELI", "KOCAELİ"],
  ["KONYA", "KONYA"],
  ["KÜTAHYA", "KÜTAHYA"],
  ["KUTAHYA", "KÜTAHYA"],
  ["MALATYA", "MALATYA"],
  ["MANİSA", "MANİSA"],
  ["MANISA", "MANİSA"],
  ["KAHRAMANMARAŞ", "KAHRAMANMARAŞ"],
  ["KAHRAMANMARAS", "KAHRAMANMARAŞ"],
  ["KAHRAMANMARAPS", "KAHRAMANMARAŞ"],
  ["MARDİN", "MARDİN"],
  ["MARDIN", "MARDİN"],
  ["MUĞLA", "MUĞLA"],
  ["MUGLA", "MUĞLA"],
  ["MUŞ", "MUŞ"],
  ["MUS", "MUŞ"],
  ["NEVŞEHİR", "NEVŞEHİR"],
  ["NEVSEHIR", "NEVŞEHİR"],
  ["NİĞDE", "NİĞDE"],
  ["NIGDE", "NİĞDE"],
  ["ORDU", "ORDU"],
  ["RİZE", "RİZE"],
  ["RIZE", "RİZE"],
  ["SAKARYA", "SAKARYA"],
  ["SAMSUN", "SAMSUN"],
  ["SİİRT", "SİİRT"],
  ["SIIRT", "SİİRT"],
  ["SİNOP", "SİNOP"],
  ["SINOP", "SİNOP"],
  ["SİVAS", "SİVAS"],
  ["SIVAS", "SİVAS"],
  ["TEKİRDAĞ", "TEKİRDAĞ"],
  ["TEKIRDAG", "TEKİRDAĞ"],
  ["TOKAT", "TOKAT"],
  ["TRABZON", "TRABZON"],
  ["TUNCELİ", "TUNCELİ"],
  ["TUNCELI", "TUNCELİ"],
  ["ŞANLIURFA", "ŞANLIURFA"],
  ["SANLIURFA", "ŞANLIURFA"],
  ["URFA", "ŞANLIURFA"],
  ["UŞAK", "UŞAK"],
  ["USAK", "UŞAK"],
  ["VAN", "VAN"],
  ["YOZGAT", "YOZGAT"],
  ["ZONGULDAK", "ZONGULDAK"],
  ["AKSARAY", "AKSARAY"],
  ["BAYBURT", "BAYBURT"],
  ["KARAMAN", "KARAMAN"],
  ["KIRIKKALE", "KIRIKKALE"],
  ["BATMAN", "BATMAN"],
  ["ŞIRNAK", "ŞIRNAK"],
  ["SIRNAK", "ŞIRNAK"],
  ["BARTIN", "BARTIN"],
  ["ARDAHAN", "ARDAHAN"],
  ["IĞDIR", "IĞDIR"],
  ["IGDIR", "IĞDIR"],
  ["YALOVA", "YALOVA"],
  ["KARABÜK", "KARABÜK"],
  ["KARABUK", "KARABÜK"],
  ["KİLİS", "KİLİS"],
  ["KILIS", "KİLİS"],
  ["OSMANİYE", "OSMANİYE"],
  ["OSMANIYE", "OSMANİYE"],
  ["DÜZCE", "DÜZCE"],
  ["DUZCE", "DÜZCE"],
]);

const districtAliases = new Map([
  ["MERKEZ", { city: "", district: "MERKEZ" }],
  ["M", { city: "", district: "MERKEZ" }],
  ["SAMANDIRA", { city: "İSTANBUL", district: "SANCAKTEPE" }],
  ["SANCAKTEPE", { city: "İSTANBUL", district: "SANCAKTEPE" }],
  ["HARACCI", { city: "İSTANBUL", district: "ARNAVUTKÖY" }],
  ["KURTKOY", { city: "İSTANBUL", district: "PENDİK" }],
  ["DUDULLU", { city: "İSTANBUL", district: "ÜMRANİYE" }],
  ["MIMARSINAN", { city: "İSTANBUL", district: "BÜYÜKÇEKMECE" }],
  ["KAVAKLI", { city: "İSTANBUL", district: "SİLİVRİ" }],
  ["ESENYURT", { city: "İSTANBUL", district: "ESENYURT" }],
  ["SILIVRI", { city: "İSTANBUL", district: "SİLİVRİ" }],
  ["TUZLA", { city: "İSTANBUL", district: "TUZLA" }],
  ["SILE", { city: "İSTANBUL", district: "ŞİLE" }],
  ["ALIAGA", { city: "İZMİR", district: "ALİAĞA" }],
  ["KESTEL", { city: "BURSA", district: "KESTEL" }],
  ["ORHANGAZI", { city: "BURSA", district: "ORHANGAZİ" }],
  ["INEGOL", { city: "BURSA", district: "İNEGÖL" }],
  ["GEMLIK", { city: "BURSA", district: "GEMLİK" }],
  ["CEHAN", { city: "ADANA", district: "CEYHAN" }],
  ["CEYHAN", { city: "ADANA", district: "CEYHAN" }],
  ["AYVALIK", { city: "BALIKESİR", district: "AYVALIK" }],
  ["MANAVGAT", { city: "ANTALYA", district: "MANAVGAT" }],
  ["ELBISTAN", { city: "KAHRAMANMARAŞ", district: "ELBİSTAN" }],
  ["SELCUKLU", { city: "KONYA", district: "SELÇUKLU" }],
  ["HADIM", { city: "KONYA", district: "HADİM" }],
  ["KARATAY", { city: "KONYA", district: "KARATAY" }],
  ["FATSA", { city: "ORDU", district: "FATSA" }],
  ["AKYURT", { city: "ANKARA", district: "AKYURT" }],
  ["GOLBASI", { city: "ANKARA", district: "GÖLBAŞI" }],
  ["BEYPAZARI", { city: "ANKARA", district: "BEYPAZARI" }],
  ["CIZRE", { city: "ŞIRNAK", district: "CİZRE" }],
  ["CORLU", { city: "TEKİRDAĞ", district: "ÇORLU" }],
  ["GOLCUK", { city: "KOCAELİ", district: "GÖLCÜK" }],
  ["GEBZE", { city: "KOCAELİ", district: "GEBZE" }],
  ["KORFEZ", { city: "KOCAELİ", district: "KÖRFEZ" }],
  ["PINARBASI", { city: "KAYSERİ", district: "PINARBAŞI" }],
  ["SILVAN", { city: "DİYARBAKIR", district: "SİLVAN" }],
  ["YESILYURT", { city: "MALATYA", district: "YEŞİLYURT" }],
  ["YUREGIR", { city: "ADANA", district: "YÜREĞİR" }],
  ["HARAMIDERE", { city: "İSTANBUL", district: "HARAMİDERE" }],
  ["ISKENDERUN", { city: "HATAY", district: "İSKENDERUN" }],
  ["ERDEMLI", { city: "MERSİN", district: "ERDEMLİ" }],
  ["BODRUM", { city: "MUĞLA", district: "BODRUM" }],
  ["BORNOVA", { city: "İZMİR", district: "BORNOVA" }],
  ["SARNIC", { city: "İZMİR", district: "SARNIÇ" }],
  ["OLTU", { city: "ERZURUM", district: "OLTU" }],
  ["IVEDIK", { city: "ANKARA", district: "İVEDİK" }],
  ["SUTCULER", { city: "ISPARTA", district: "SÜTÇÜLER" }],
  ["GEMEREK", { city: "SİVAS", district: "GEMEREK" }],
  ["ALANYA", { city: "ANTALYA", district: "ALANYA" }],
  ["NIKSAR", { city: "TOKAT", district: "NİKSAR" }],
  ["CATALCA", { city: "İSTANBUL", district: "ÇATALCA" }],
  ["GUNESLI", { city: "KAYSERİ", district: "GÜNEŞLİ" }],
  ["KARATAS", { city: "GAZİANTEP", district: "KARATAŞ" }],
]);

const knownDistricts = new Map([...districtAliases].map(([alias, details]) => [alias, details.city]));
const addressNoiseTokens = new Set(["OCAK", "SUBAT", "MART", "NISAN", "MAYIS", "HAZIRAN", "TEMMUZ", "AGUSTOS", "EYLUL", "EKIM", "KASIM", "ARALIK", "GEZICI", "YOLU", "BINEK", "IL", "ILCE"]);

// Eşlenen tablo satırını firma, alıcı, tutar ve diğer alanları içeren taslağa dönüştürür.
export function sheetRowToDraft(row, rowNo) {
  const firm = firms.find((item) => {
    const issuer = normalizeText(row.issuer);
    return issuer === normalizeText(item.key) || issuer === normalizeText(item.name);
  });
  const totals = calculateTotals(row.total, DEFAULT_VAT_RATE);
  const isCompany = /^\d{10}$/.test(row.taxId) || Boolean(row.title && !row.firstName && !row.lastName);
  return {
    id: crypto.randomUUID(),
    selected: true,
    rowNo,
    raw: "",
    sourceType: row.sourceType,
    sourceKey: row.sourceKey,
    sourceRow: row.sourceRow,
    sourceTimestamp: row.timestamp,
    sourceIssuer: row.issuer,
    sourceReference: "",
    sourceWarnings: row.sourceWarnings || [],
    issueDate: row.issueDate,
    issueTime: currentTime(),
    invoiceType: "SATIŞ",
    issuerKey: firm?.key || "",
    customerType: isCompany ? "company" : "person",
    taxId: row.taxId || DEFAULT_TAX_ID,
    taxIdProvided: row.taxIdProvided,
    taxIdConfirmed: row.taxIdConfirmed,
    title: isCompany ? displayUpper(row.title) : "",
    firstName: displayUpper(row.firstName),
    lastName: displayUpper(row.lastName),
    taxOffice: "",
    city: displayUpper(row.city),
    district: displayUpper(row.district),
    addressDetected: Boolean(row.city && row.district),
    serviceName: "",
    quantity: 1,
    unit: "Adet",
    total: totals.gross,
    vatRate: DEFAULT_VAT_RATE,
    net: totals.net,
    vat: totals.vat,
    plate: displayUpper(row.plate),
    phone: row.phone,
    note: row.note || "",
    status: "Hazır",
    warnings: [],
  };
}

// Ham metni kullanıcının ayracı veya kayıt sınırlarını belirleyen kurallar ile gruplara ayırır.
function splitRecords(raw, separator) {
  const marker = String(separator || "").trim();
  if (marker) {
    const records = [[]];
    for (const line of String(raw).split(/\r\n|\n|\r/)) {
      const trimmed = line.trim();
      if (trimmed === marker) records.push([]);
      else if (trimmed && !isSeparatorLine(trimmed)) records.at(-1).push(trimmed);
    }
    return records.filter((lines) => recordCoreScore(lines) >= 2);
  }
  const separatedRaw = String(raw).replace(/^\s*(?:!+|[-=_*]{2,})\s*$/gm, "\n");
  const paragraphs = separatedRaw
    .split(/\n\s*\n/g)
    .map((block) => block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
    .filter((block) => block.length);

  const sourceGroups = paragraphs.length ? paragraphs : [raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)];
  const groups = sourceGroups
    .flatMap((lines) => splitLongRecord(lines))
    .map((lines) => lines.filter((line) => !isSeparatorLine(line)));
  return mergeContinuationGroups(groups).filter(isMeaningfulRecordGroup);
}

// Ayrı gruplara bölünen ancak birbirini tamamlayan kayıt parçalarını birleştirir.
function mergeContinuationGroups(groups) {
  let merged = groups.map((lines) => [...lines]);

  for (let index = 0; index < merged.length - 1; index += 1) {
    const current = merged[index];
    const next = merged[index + 1];
    if (!areComplementaryRecordFragments(current, next)) continue;

    merged[index] = [];
    merged[index + 1] = [...current, ...next];
  }

  merged = merged.filter((lines) => lines.length);

  for (let index = 0; index < merged.length; index += 1) {
    const lines = merged[index];
    if (!lines.length || recordCoreScore(lines) >= 2) continue;
    const previous = merged[index - 1];
    const next = merged[index + 1];

    if (previous?.length && recordCoreScore(previous) >= 2) {
      const phoneLines = !detectPhone(previous) ? lines.filter((line) => detectPhone([line])) : [];
      const plateLines = !detectPlate(previous) ? lines.filter(isPlateLine) : [];
      if (phoneLines.length || plateLines.length) merged[index - 1] = [...previous, ...phoneLines, ...plateLines];
    }
    if (next?.length && recordCoreScore(next) >= 2) {
      const plateLines = !detectPlate(next) ? lines.filter(isPlateLine) : [];
      if (plateLines.length) merged[index + 1] = [...plateLines, ...next];
    }
    merged[index] = [];
  }

  return merged.filter((lines) => lines.length);
}

function areComplementaryRecordFragments(leftLines, rightLines) {
  if (!leftLines?.length || !rightLines?.length) return false;

  const left = recordCorePresence(leftLines);
  const right = recordCorePresence(rightLines);
  const leftScore = Object.values(left).filter(Boolean).length;
  const rightScore = Object.values(right).filter(Boolean).length;
  const combinedScore = Object.keys(left).filter((key) => left[key] || right[key]).length;
  const overlap = Object.keys(left).some((key) => left[key] && right[key]);
  const leftHasAnchor = leftLines.some((line) => isReferenceLine(cleanLine(line)) || isPlateLine(cleanLine(line)));
  const rightHasAnchor = rightLines.some((line) => isReferenceLine(cleanLine(line)) || isPlateLine(cleanLine(line)));

  return leftScore > 0
    && rightScore > 0
    && leftScore < 3
    && rightScore < 3
    && combinedScore === 3
    && !overlap
    && leftHasAnchor
    && rightHasAnchor;
}

function recordCorePresence(lines) {
  const cleanedLines = lines.map(cleanLine).filter(Boolean);
  const firm = detectIssuer(cleanedLines, "");
  return {
    firm: Boolean(firm),
    total: Boolean(detectTotal(cleanedLines)),
    name: Boolean(detectName(cleanedLines, firm, "person")),
  };
}

function recordCoreScore(lines) {
  return Object.values(recordCorePresence(lines)).filter(Boolean).length;
}

function isMeaningfulRecordGroup(lines) {
  if (!lines.length) return false;
  const cleanedLines = lines.map(cleanLine).filter(Boolean);
  const hasReference = cleanedLines.some(isReferenceLine);
  const hasPlate = cleanedLines.some(isPlateLine);
  if (!hasReference && !hasPlate) return false;

  return (hasReference || hasPlate) && recordCoreScore(cleanedLines) >= 2;
}

function splitLongRecord(lines) {
  const groups = [];
  let current = [];

  for (const line of lines) {
    const currentHasPlate = current.some(isPlateLine);
    const startsWithPlate = isPlateLine(line) && (currentHasPlate || recordCoreScore(current) >= 2);
    const startsNew = (current.length >= 3 && isReferenceLine(line)) || startsWithPlate;
    if (startsNew) {
      const carriedName = startsWithPlate && currentHasPlate ? trailingNameForNextRecord(current) : "";
      groups.push(carriedName ? current.slice(0, -1) : current);
      current = carriedName ? [carriedName, line] : [line];
    } else {
      current.push(line);
    }
  }

  if (current.length) groups.push(current);
  return groups;
}

function trailingNameForNextRecord(lines) {
  if (lines.length < 2) return "";
  const lastLine = cleanLine(lines.at(-1));
  const trailingName = detectName([lastLine], null, "person");
  if (!trailingName) return "";

  const firm = detectIssuer(lines.map(cleanLine).filter(Boolean), "");
  const selectedName = detectName(lines.map(cleanLine).filter(Boolean), firm, "person");
  return selectedName && normalizeText(selectedName) !== normalizeText(trailingName) ? lines.at(-1) : "";
}

// Bir kayıt grubundan firma, alıcı, kimlik, adres, plaka, telefon ve tutarı çıkarır.
function parseRecord(lines, rowNo, issueDate, defaultFirmKey) {
  const cleanedLines = lines.map(cleanLine).filter(Boolean);
  const firm = detectIssuer(cleanedLines, defaultFirmKey);
  const sourceReference = detectReference(cleanedLines);
  const plate = detectPlate(cleanedLines);
  const phone = detectPhone(cleanedLines);
  const taxInfo = detectTaxId(cleanedLines, firm);
  const fullName = detectName(cleanedLines, firm, taxInfo.type);
  const nameParts = splitName(fullName);
  const address = detectAddress(cleanedLines);
  const total = detectTotal(cleanedLines);
  const totals = calculateTotals(total || 0, DEFAULT_VAT_RATE);
  const warnings = [];

  if (!firm) warnings.push("Firma bulunamadı");
  if (!fullName) warnings.push("Alıcı adı/unvanı bulunamadı");
  if (!total) warnings.push("Fiyat bulunamadı");
  if (!address.detected) warnings.push("Adres bulunamadı");
  if (taxInfo.raw && !taxInfo.valid) warnings.push("TC/VKN kontrol et");

  return {
    id: crypto.randomUUID(),
    selected: true,
    rowNo,
    raw: lines.join("\n"),
    sourceReference,
    issueDate,
    issueTime: currentTime(),
    invoiceType: "SATIŞ",
    issuerKey: firm?.key || defaultFirmKey || "",
    customerType: taxInfo.type,
    taxId: taxInfo.value || DEFAULT_TAX_ID,
    taxIdProvided: Boolean(taxInfo.raw),
    taxIdConfirmed: !taxInfo.raw,
    title: taxInfo.type === "company" ? fullName : "",
    firstName: taxInfo.type === "person" ? nameParts.firstName : "",
    lastName: taxInfo.type === "person" ? nameParts.lastName : "",
    taxOffice: "",
    city: address.city,
    district: address.district,
    addressDetected: address.detected,
    serviceName: "",
    quantity: 1,
    unit: "Adet",
    total,
    vatRate: DEFAULT_VAT_RATE,
    net: totals.net,
    vat: totals.vat,
    plate,
    phone,
    status: warnings.length ? "Kontrol" : "Hazır",
    warnings,
  };
}

function cleanLine(line) {
  return line
    .replace(/[*_`]+/g, "")
    .replace(/^[-=_]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isSeparatorLine(line) {
  return /^(?:!+|[-=_*]{2,})$/.test(String(line).trim());
}

function detectIssuer(lines, defaultFirmKey) {
  const haystack = normalizeText(lines.join(" "));
  const found = firms.find((firm) => haystack.includes(normalizeText(firm.name)) || haystack.includes(normalizeText(firm.key)));
  if (found) return found;
  return firms.find((firm) => firm.key === defaultFirmKey) || null;
}

// Satırlarda plaka biçimine uyan değeri arar.
export function detectPlate(lines) {
  for (const line of lines) {
    const match = normalizeText(line).match(/\b(0?[1-9]|[1-7][0-9]|8[01])\s*[A-ZÇĞİÖŞÜ]{1,3}\s*\d{2,4}\b/);
    if (match) return match[0].replace(/\s+/g, "").toUpperCase();
  }
  return "";
}

function isPlateLine(line) {
  const value = normalizeText(line).replace(/^PLAKA\s*/, "").trim();
  const plate = detectPlate([value]);
  if (!plate) return false;
  const remainder = value.replace(plate, "").trim();
  return !remainder || /^\d{6}$/.test(remainder);
}

function detectReference(lines) {
  const exact = lines.find(isReferenceLine);
  if (exact) return exact.trim();
  for (const line of lines) {
    const plate = detectPlate([line]);
    if (!plate) continue;
    const remainder = normalizeText(line).replace(plate, " ");
    const match = remainder.match(/\b\d{6}\b/);
    if (match) return match[0];
  }
  return "";
}

// Satırlardan telefon numarasını belirler ve kullanılabilir biçime dönüştürür.
function detectPhone(lines) {
  for (const line of lines) {
    if (line.toUpperCase().includes("TC")) continue;
    const matches = String(line).match(/(?:\+?90[\s().-]*)?0?5(?:[\s().-]*\d){9}/g) || [];
    for (const match of matches) {
      const normalized = normalizePhone(match.replace(/\D/g, ""));
      if (normalized) return normalized;
    }
  }
  return "";
}

export function normalizePhone(digits) {
  let value = digits;
  if (value.startsWith("90") && value.length === 12) value = value.slice(2);
  if (value.startsWith("0") && value.length === 11) value = value.slice(1);
  if (value.length === 10 && value.startsWith("5")) return value;
  return "";
}

function detectTaxId(lines, firm) {
  for (const line of lines) {
    const upper = normalizeText(line);
    if (firm && (upper.includes(normalizeText(firm.name)) || upper.includes(normalizeText(firm.key)))) continue;

    const digits = line.replace(/\D/g, "");
    const hasTaxLabel = /\b(TC|TCKN|TC KIMLIK|VKN|VERGI|VERGI NO|VERGI NUMARASI)\b/.test(upper);
    const isBareValidTckn = digits.length === 11 && isValidTckn(digits);
    if (!hasTaxLabel && !isBareValidTckn) continue;

    if (digits.length === 11) {
      return { type: "person", raw: digits, value: digits, valid: isValidTckn(digits) };
    }
    if (digits.length === 10) {
      return { type: "company", raw: digits, value: digits, valid: isValidVkn(digits) };
    }
    return { type: "person", raw: "", value: DEFAULT_TAX_ID, valid: false };
  }
  return { type: "person", raw: "", value: DEFAULT_TAX_ID, valid: true };
}

// Rol etiketleri ve gürültü satırlarını değerlendirerek alıcı adını belirler.
function detectName(lines, firm, customerType) {
  const firmTerms = firms.flatMap((item) => [normalizeText(item.name), normalizeText(item.key)]);
  const issuerIndex = firm ? lines.findIndex((line) => {
    const normalized = normalizeText(line);
    return normalized.includes(normalizeText(firm.name)) || normalized.includes(normalizeText(firm.key));
  }) : -1;
  const candidates = lines.map((line, index) => ({ line, index, value: stripNameLabel(line) })).filter(({ line, index, value }) => {
    const normalized = normalizeText(value);
    if (normalized.length < 5) return false;
    if (/\d/.test(value)) return false;
    if (firmTerms.some((term) => normalized.includes(term))) return false;
    if (firm && normalized.includes(normalizeText(firm.name))) return false;
    if (isNoiseLine(line)) return false;
    if (isNameNoiseLine(line, customerType)) return false;
    const addressMatch = detectProvinceInLine(line);
    const appearsAfterIssuer = issuerIndex >= 0 && index > issuerIndex;
    if (addressMatch.city && !hasNameRoleMarker(line) && !appearsAfterIssuer && normalized.split(" ").length <= 3) return false;
    if (knownDistricts.has(normalized)) return false;
    return normalized.split(" ").filter((part) => part.length > 1).length >= 2;
  });

  candidates.sort((a, b) => {
    const roleDifference = nameRoleScore(b.line) - nameRoleScore(a.line);
    if (roleDifference) return roleDifference;
    const aAfterIssuer = issuerIndex >= 0 && a.index > issuerIndex ? 1 : 0;
    const bAfterIssuer = issuerIndex >= 0 && b.index > issuerIndex ? 1 : 0;
    return bAfterIssuer - aAfterIssuer || a.index - b.index;
  });
  return displayUpper(candidates[0]?.value || "");
}

function hasNameRoleMarker(line) {
  const normalized = normalizeText(line);
  return /\(\s*(?:G(?:\s*\.\s*O)?|O|GONDEREN)\s*\)|\s(?:G|O|R)(?:\s+VE\s+G)?\s*$/.test(normalized);
}

function nameRoleScore(line) {
  const normalized = normalizeText(line);
  if (/\(\s*O\s*\)|\sO\s*$/.test(normalized)) return 30;
  if (/\(\s*G\s*\.\s*O\s*\)|\sO\s+VE\s+G\s*$|\sG\s+O\s*$/.test(normalized)) return 20;
  if (/GONDEREN|\(\s*G\s*\)|\sG\s*$/.test(normalized)) return -20;
  return 0;
}

function stripNameLabel(line) {
  return String(line)
    .replace(/^(?:AD\s*SOYAD|ADI\s*SOYADI|ISIM|İSİM|MUSTERI|MÜŞTERİ|UNVAN|ÜNVAN|GÖNDEREN)\s*[:=-]?\s*/i, "")
    .replace(/\(\s*(?:G\s*\.?\s*[ÖO]|G|[ÖO]|GÖNDEREN)\s*\)/gi, "")
    .replace(/\s+(?:(?:G|[ÖO]|R)\s*(?:VE\s*)?){1,3}\.?$/i, "")
    .replace(/[*_`]+/g, "")
    .replace(/^[\s,;:-]+|[\s,;:-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isNameNoiseLine(line, customerType) {
  const normalized = normalizeText(line);
  if (/@/.test(line)) return true;
  if (/^(KANAL\s+YOK|GONDEREN\s+YOK)\b/.test(normalized)) return true;
  if (/^(GENEL\s+M\.?|GENEL\s+MERKEZ|F\.?\s*PLAKADAN|M\.?\s*TEKRARI|TEKRAR|TADILAT|YENI|PLAKA)\b/.test(normalized)) return true;
  if (customerType !== "company" && /\b(TEB|GARANTI|AKBANK|BANKA|BANKASI|HALKBANK|VAKIFBANK|ZIRAAT|DENIZBANK|QNB|ENPARA|YAPI\s+KREDI)\b/.test(normalized)) return true;
  return false;
}

export function splitName(fullName) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  return {
    firstName: parts.slice(0, -1).join(" "),
    lastName: parts.at(-1),
  };
}

// Şehir ve ilçe bilgilerini adres satırlarından ayırır.
function detectAddress(lines) {
  const candidates = lines
    .map((line, index) => ({ ...detectProvinceInLine(stripAddressLabel(line)), index }))
    .filter((candidate) => candidate.city)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  let city = candidates[0]?.city || "";
  let district = candidates[0]?.district || "";

  if (!district) {
    for (const line of lines) {
      const normalized = normalizeText(line);
      const details = districtAliases.get(normalized)
        || normalized.split(/\s+/).map((token) => districtAliases.get(token)).find(Boolean);
      if (details && (!city || !details.city || details.city === city)) {
        district = details.district;
        city = city || details.city;
        break;
      }
    }
  }

  if (city && !district) district = DEFAULT_DISTRICT;

  return {
    city,
    district,
    detected: Boolean(city && district),
  };
}

function stripAddressLabel(line) {
  return String(line).replace(/^(?:ADRES|IL(?:CE)?|İL(?:ÇE)?)\s*[:=-]?\s*/i, "").trim();
}

function detectProvinceInLine(line) {
  const prepared = String(line)
    .replace(/GAZ[Iİ]ANPTEP/gi, "GAZİANTEP")
    .replace(/\bG\s+ANTEP\b/gi, "GAZİANTEP")
    .replace(/[./]/g, " ");
  const rawTokens = prepared.split(/\s+/).filter(Boolean);
  const tokens = rawTokens.map(normalizeText);
  let city = "";
  let cityToken = "";

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (tokens[index + 1] === "YOLU") continue;
    if (provinceAliases.has(token)) {
      city = provinceAliases.get(token);
      cityToken = token;
      break;
    }
  }

  if (!city) return { city: "", district: "", score: 0 };

  const districtTokens = tokens
    .map((token, index) => ({ token, raw: rawTokens[index] }))
    .filter(({ token }) => token !== cityToken)
    .filter(({ token }) => !provinceAliases.has(token))
    .filter(({ token }) => !token.match(/^\d/))
    .filter(({ token }) => !addressNoiseTokens.has(token));

  const districtMatch = districtTokens
    .map(({ token }) => districtAliases.get(token))
    .find((details) => details && (!details.city || details.city === city));
  const genericDistrict = districtTokens.find(({ token }) => token.length > 1);

  return {
    city,
    district: districtMatch?.district || displayUpper(genericDistrict?.raw || ""),
    score: districtMatch ? 4 : genericDistrict ? 3 : 2,
  };
}

// Para ifadesi ve sayı biçimine göre fatura tutarını belirler.
function detectTotal(lines) {
  const prices = [];
  lines.forEach((line, index) => {
    const normalized = normalizeText(line);
    if (/@/.test(line)) return;
    if (normalized.includes("TC") || normalized.includes("VKN")) return;
    if (isReferenceLine(line) || isPlateLine(line)) return;
    if (/\b\d{1,2}[./-]\d{1,2}[./-]\d{4}\b/.test(line)) return;
    if (/\b\d{1,2}[:.]\d{2}(?::\d{2})?\b/.test(line)) return;
    if (detectPhone([line])) return;
    const matches = line.match(/\d[\d.,]*/g) || [];
    matches.forEach((match) => {
      const value = parseTurkishNumber(match);
      if (value >= 100 && value <= 99999) prices.push({ value, index, hasTl: /TL|₺/i.test(line) });
    });
  });

  if (!prices.length) return 0;
  return prices.sort((a, b) => Number(b.hasTl) - Number(a.hasTl)
    || Number(b.value < 10_000) - Number(a.value < 10_000)
    || b.index - a.index)[0].value;
}

function isReferenceLine(line) {
  const normalized = normalizeText(line);
  return /^\d{6}$/.test(line.trim()) || /^(REF|REFERANS)\b/.test(normalized);
}

function isNoiseLine(line) {
  const normalized = normalizeText(line);
  if (!normalized) return true;
  if (isSeparatorLine(line)) return true;
  if (isReferenceLine(line)) return true;
  if (isPlateLine(line)) return true;
  if (/\b\d{1,2}[./-]\d{1,2}[./-]\d{4}\b/.test(line)) return true;
  if (/\b\d{1,2}[:.]\d{2}(?::\d{2})?\b/.test(line)) return true;
  if (/^\d+(\s*TL)?$/.test(normalized)) return true;
  if (/^(M\s+TEKRARI|PLAKA|TC|TCKN|VKN|YENI|YENİ)/.test(normalized)) return true;
  if (detectPhone([line])) return true;
  return false;
}

export function parseTurkishNumber(value) {
  const clean = String(value).replace(/[^\d.,]/g, "");
  if (!clean) return 0;

  const lastComma = clean.lastIndexOf(",");
  const lastDot = clean.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    const decimalSeparator = lastComma > lastDot ? "," : ".";
    const thousandsSeparator = decimalSeparator === "," ? "." : ",";
    return Number(clean.replaceAll(thousandsSeparator, "").replace(decimalSeparator, "."));
  }

  const separator = lastComma >= 0 ? "," : lastDot >= 0 ? "." : "";
  if (!separator) return Number(clean);
  const parts = clean.split(separator);
  const isThousands = parts.length > 2 || (parts.length === 2 && parts[1].length === 3);
  return Number(isThousands ? parts.join("") : `${parts[0]}.${parts[1] || "0"}`);
}


// Zorunlu fatura bilgilerine ve firma kurallarına göre kontrol uyarılarını üretir.
export function validateDraft(draft) {
  const firm = firms.find((item) => item.key === draft.issuerKey);
  const rules = fieldRulesOf(firm);
  const warnings = sectorWarnings(draft, rules);
  const issuer = issuerDetailsFromDraft(draft, firms);
  if (!draft.issueDate) warnings.push("Fatura tarihi bulunamadı");
  else {
    const date = new Date(`${draft.issueDate}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.issueDate) || Number.isNaN(date.getTime())
        || date.toISOString().slice(0, 10) !== draft.issueDate) warnings.push('Fatura tarihi geçersiz');
  }
  if (!firm) warnings.push("Firma bulunamadı");
  if (!issuer.issuerName) warnings.push("Kesen firma ünvanı yok");
  if (!issuer.issuerVkn) warnings.push("Kesen firma VKN yok");
  else if (!isValidVkn(issuer.issuerVkn)) warnings.push("Kesen firma VKN kontrol et");
  if (!issuer.issuerTaxOffice) warnings.push("Kesen firma vergi dairesi yok");
  if (draft.customerType === "company" && !draft.title) warnings.push("Alıcı unvanı bulunamadı");
  if (draft.customerType !== "company" && (!draft.firstName || !draft.lastName)) warnings.push("Ad soyad bulunamadı");
  if (!Number.isFinite(Number(draft.total)) || Number(draft.total) <= 0) warnings.push('Tutar sıfırdan büyük bir sayı olmalıdır');
  if (!draft.taxId) warnings.push("TC/VKN yok");
  if (draft.taxId === DEFAULT_TAX_ID && draft.taxIdProvided !== true && draft.taxIdConfirmed !== true) warnings.push("TC/VKN yok, 11111111111 kullanılacak");
  if (draft.taxId && draft.taxId !== DEFAULT_TAX_ID) {
    const needsVkn = isSheetDraft(draft) ? draft.customerType === "company" : draft.taxId.length === 10;
    const valid = needsVkn ? isValidVkn(draft.taxId) : isValidTckn(draft.taxId);
    if (!valid) warnings.push("TC/VKN kontrol et");
  }
  if (isSheetDraft(draft) && draft.customerType === "company" && draft.taxId === DEFAULT_TAX_ID) warnings.push("Firma alıcısı için VKN gerekli");
  if (draft.duplicate) warnings.push("Mükerrer kayıt");
  return [...new Set(warnings)];
}

export function invoiceFingerprint(item) {
  if (item.sourceKey) return String(item.sourceKey).toLocaleUpperCase("tr-TR");
  return invoiceContentFingerprint(item);
}

function invoiceContentFingerprint(item) {
  const issuer = normalizeText(item.issuerKey || "");
  const issueDate = item.issueDate || "";
  const reference = String(item.sourceReference || "").replace(/\D/g, "");
  if (issuer && reference) return `${issuer}|${issueDate}|REF:${reference}`;

  const taxId = String(item.taxId || "").replace(/\D/g, "");
  const identity = taxId && taxId !== DEFAULT_TAX_ID ? taxId : normalizeText(customerDisplayName(item));
  const plate = normalizeText(item.plate || "").replace(/\s/g, "");
  const total = roundMoney(item.total || 0).toFixed(2);
  if (!issuer || !issueDate || (!identity && !plate) || Number(total) <= 0) return "";
  return `${issuer}|${issueDate}|${identity}|${plate}|${total}`;
}

// Önceki faturaları karşılaştırma anahtarlarıyla indeksleyerek tekrar kontrolünü hızlandırır.
export function buildInvoiceDuplicateIndex(invoices) {
  return {
    saved: new Set(invoices.map(invoiceFingerprint).filter(Boolean)),
    sheets: new Set(invoices.filter(isSheetDraft).map(invoiceContentFingerprint).filter(Boolean)),
  };
}

// Tablodaki verileri satır konumu ve otomatik aktarım zamanı hariç karşılaştır.
function sheetRowFingerprint(draft) {
  return JSON.stringify([
    draft.sourceTimestamp, draft.issuerKey || draft.sourceIssuer, draft.issueDate,
    draft.customerType, draft.taxId, draft.title, draft.firstName, draft.lastName,
    draft.city, draft.district, draft.plate, draft.phone, draft.note, draft.salesChannel,
    draft.serviceName, draft.quantity, draft.unit, draft.vatRate, draft.total, draft.totalInput,
  ]);
}

// Mevcut taslakları eksik alan ve mükerrerlik açısından yeniden değerlendirir.
export function revalidateIndexedDrafts(drafts, index) {
  const seen = new Set();
  drafts.forEach((draft) => {
    const fingerprint = invoiceFingerprint(draft);
    const batchKey = isSheetDraft(draft) ? sheetRowFingerprint(draft) : fingerprint;
    draft.duplicate = Boolean((fingerprint && index.saved.has(fingerprint))
      || (batchKey && seen.has(batchKey))
      || (isSheetDraft(draft) && index.sheets.has(invoiceContentFingerprint(draft))));
    if (batchKey && !draft.duplicate) seen.add(batchKey);
    draft.warnings = validateDraft(draft);
    draft.status = draft.warnings.length ? "Kontrol" : "Hazır";
  });
}

export function revalidateDrafts(drafts, invoices = []) {
  revalidateIndexedDrafts(drafts, buildInvoiceDuplicateIndex(invoices));
}

// Ham metni kayıt gruplarına ayırır, her gruptan taslak çıkarır ve taslakları doğrular.
export function parseBulkText(raw, issueDate, defaultFirmKey, invoices = [], separator = "") {
  const groups = splitRecords(raw, separator);
  const drafts = groups.map((lines, index) => parseRecord(lines, index + 1, issueDate, defaultFirmKey));
  revalidateDrafts(drafts, invoices);
  return drafts;
}

const BASE_URLS = {
  PROD: "https://earsivportal.efatura.gov.tr",
  TEST: "https://earsivportaltest.efatura.gov.tr",
};

function fixed(value) {
  return (Number(value) || 0).toFixed(2);
}

function unitPriceText(value) {
  const number = Number(value) || 0;
  return Number(fixed(number)) === number ? fixed(number) : number.toFixed(8).replace(/0+$/, '');
}

function portalMessage(payload) {
  const raw = payload?.messages?.[0];
  if (typeof raw === "string") return raw;
  if (raw && typeof raw === "object") return String(raw.text || "");
  return String(payload?.data || "");
}

function normalized(value) {
  return String(value || "").toLocaleUpperCase("tr-TR").replace(/\s+/g, " ").trim();
}

export function verifiedOfficialDocumentNumber(records, ettn) {
  const id = String(ettn || '').trim().toLowerCase();
  if (!id || !Array.isArray(records)) return '';
  const record = records.find((entry) => String(entry?.ettn || '').trim().toLowerCase() === id);
  if (normalized(record?.onayDurumu) !== 'ONAYLANDI') return '';
  return [record.belgeNumarasi, record.faturaNumarasi, record.belgeNo, record.faturaNo]
    .map((value) => String(value || '').trim().toUpperCase())
    .find((value) => /^[A-Z0-9]{3}\d{13}$/.test(value)) || '';
}

export function toGibDraftPayload(details) {
  return {
    belgeNumarasi: details.documentNumber || "",
    faturaTarihi: details.date,
    saat: details.time,
    paraBirimi: details.currency || "TRY",
    dovzTLkur: details.currencyRate || "0",
    faturaTipi: details.invoiceType || "SATIS",
    hangiTip: details.hangiTip || "5000/30000",
    siparisNumarasi: "",
    siparisTarihi: "",
    irsaliyeNumarasi: details.dispatchNumber || "",
    irsaliyeTarihi: details.dispatchDate || "",
    fisNo: "",
    fisTarihi: "",
    fisSaati: " ",
    fisTipi: " ",
    zRaporNo: "",
    okcSeriNo: "",
    vknTckn: details.taxIDOrTRID || "11111111111",
    aliciUnvan: details.title || "",
    aliciAdi: details.name || "",
    aliciSoyadi: details.surname || "",
    bulvarcaddesokak: details.fullAddress || "",
    binaAdi: "",
    binaNo: "",
    kapiNo: "",
    kasabaKoy: "",
    mahalleSemtIlce: details.district || "",
    sehir: details.city || "",
    ulke: details.country || "Türkiye",
    postaKodu: "",
    tel: "",
    fax: "",
    eposta: details.email || "",
    websitesi: "",
    vergiDairesi: details.taxOffice || "",
    iadeTable: [],
    ozelMatrahTutari: "0",
    ozelMatrahOrani: 0,
    ozelMatrahVergiTutari: "0.00",
    vergiCesidi: " ",
    malHizmetTable: details.items.map((item) => ({
      iskontoArttm: item.discount || "İskonto",
      malHizmet: item.name,
      miktar: Number(item.quantity) || 1,
      birim: item.unitType || "C62",
      birimFiyat: unitPriceText(item.unitPrice),
      fiyat: fixed(item.price),
      iskontoOrani: Number(item.discountRate) || 0,
      iskontoTutari: fixed(item.discountAmount),
      iskontoNedeni: item.discountReason || "",
      malHizmetTutari: fixed(item.lineAmount ?? (Number(item.quantity) || 1) * (Number(item.unitPrice) || 0)),
      kdvOrani: String(Number(item.VATRate) || 0),
      vergiOrani: Number(item.taxRate) || 0,
      kdvTutari: fixed(item.VATAmount),
      vergininKdvTutari: fixed(item.VATAmountOfTax),
    })),
    tip: "İskonto",
    matrah: fixed(details.grandTotal),
    malhizmetToplamTutari: fixed(details.lineTotal ?? details.grandTotal),
    toplamIskonto: fixed(details.totalDiscount),
    hesaplanankdv: fixed(details.totalVAT),
    vergilerToplami: fixed(details.totalVAT),
    vergilerDahilToplamTutar: fixed(details.grandTotalInclVAT),
    toplamMasraflar: "0",
    odenecekTutar: fixed(details.paymentTotal),
    not: details.note || "",
  };
}

async function runCommand(environment, token, command, pageName, data, fetchImpl) {
  const response = await fetchImpl(`${BASE_URLS[environment]}/earsiv-services/dispatch`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
    },
    body: `cmd=${command}&callid=${crypto.randomUUID()}&pageName=${pageName}&token=${token}&jp=${encodeURIComponent(JSON.stringify(data))}`,
  });
  if (!response.ok) throw new Error("GİB Portal taslak isteğini kabul etmedi.");
  const payload = await response.json();
  if (payload.error && payload.error !== "0") throw new Error(portalMessage(payload) || "GİB Portal hatası.");
  return payload;
}

function findCreatedDraft(records, previousIds, details) {
  const recipientId = String(details.taxIDOrTRID || "");
  const expectedName = normalized(details.title || [details.name, details.surname].filter(Boolean).join(" "));
  const candidates = records.filter((record) => !previousIds.has(record.ettn) && String(record.aliciVknTckn || "") === recipientId);
  return candidates.find((record) => normalized(record.aliciUnvanAdSoyad).includes(expectedName)) || (candidates.length === 1 ? candidates[0] : null);
}

export async function createVerifiedGibDraft(client, environment, token, details, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const waitImpl = options.waitImpl || ((milliseconds) => new Promise((resolveWait) => setTimeout(resolveWait, milliseconds)));
  const before = await client.getAllInvoicesByDateRange(token, { startDate: details.date, endDate: details.date });
  const previousIds = new Set(before.map((record) => record.ettn));
  const response = await runCommand(environment, token, "EARSIV_PORTAL_FATURA_OLUSTUR", "RG_BASITFATURA", toGibDraftPayload(details), fetchImpl);
  const message = String(response.data || "");
  if (!normalized(message).includes("BAŞARIYLA OLUŞTURULMUŞTUR")) {
    throw new Error(message || "GİB Portal taslağı oluşturmadı.");
  }

  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (attempt) await waitImpl(750);
    const records = await client.getAllInvoicesByDateRange(token, { startDate: details.date, endDate: details.date });
    const created = findCreatedDraft(records, previousIds, details);
    if (created) return { accepted: true, draft: { date: details.date, uuid: created.ettn, portalRecord: created } };
  }
  return { accepted: true, draft: null };
}

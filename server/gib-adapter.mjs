const DEFAULT_TAX_ID = "11111111111";

function portalDate(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value || "");
}

function portalTime(value) {
  const time = String(value || "").trim();
  return /^\d{2}:\d{2}:\d{2}$/.test(time) ? time : /^\d{2}:\d{2}$/.test(time) ? `${time}:00` : "00:00:00";
}

function customerName(invoice) {
  if (invoice.customerType === "company") return String(invoice.title || "").trim();
  return [invoice.firstName, invoice.lastName].filter(Boolean).join(" ").trim();
}

function portalInvoiceType(value) {
  return String(value || "SATIS")
    .toLocaleUpperCase("tr-TR")
    .replace(/İ/g, "I")
    .replace(/Ş/g, "S")
    .replace(/Ğ/g, "G")
    .replace(/Ü/g, "U")
    .replace(/Ö/g, "O")
    .replace(/Ç/g, "C");
}

function portalPhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 10 && digits.startsWith("5")) return `0${digits}`;
  if (digits.length === 12 && digits.startsWith("90")) return `0${digits.slice(2)}`;
  return digits;
}

export function validateGibDraft(invoice, firm, rules = null) {
  const errors = [];
  const issuerVkn = String(invoice.issuerVkn || firm?.vkn || "").replace(/\D/g, "");
  const addressOpen = !rules || rules.adres?.shown !== false;
  const phoneOpen = !rules || rules.telefon?.shown !== false;
  if (invoice.status !== "Hazır") errors.push("Fatura Hazır durumda değil");
  if (!firm || invoice.issuerKey !== firm.key) errors.push("Faturayı kesen firma eşleşmiyor");
  if (issuerVkn.length !== 10) errors.push("Kesen firma VKN eksik veya hatalı");
  if (!(invoice.issuerTaxOffice || firm?.taxOffice)) errors.push("Kesen firma vergi dairesi eksik");
  if (!/^\d{10,11}$/.test(String(invoice.taxId || ""))) errors.push("Alıcı TC/VKN eksik veya hatalı");
  if (invoice.taxIdProvided === false && invoice.taxId === DEFAULT_TAX_ID && invoice.taxIdConfirmed !== true) errors.push("Alıcı TC/VKN mesajda bulunamadı ve 11111111111 kullanımı onaylanmadı");
  if (!customerName(invoice)) errors.push("Alıcı adı veya unvanı eksik");
  if (addressOpen && (!invoice.city || !invoice.district)) errors.push("Alıcı şehir veya ilçe bilgisi eksik");
  if (phoneOpen && invoice.phone && !/^05\d{9}$/.test(portalPhone(invoice.phone))) errors.push("Alıcı telefonu hatalı");
  if (!(Number(invoice.total) > 0) || !(Number(invoice.net) > 0)) errors.push("Fatura tutarı hatalı");
  return errors;
}

export function toGibPortalInvoice(invoice) {
  const quantity = Number(invoice.quantity) || 1;
  const net = Number(invoice.net) || 0;
  const vat = Number(invoice.vat) || 0;
  const gross = Number(invoice.total) || 0;
  const serviceName = String(invoice.serviceName || "HİZMET BEDELİ").trim();
  const itemName = invoice.plate ? `${serviceName} - PLAKA: ${invoice.plate}` : serviceName;
  const phoneNumber = portalPhone(invoice.phone);
  const note = [
    invoice.plate ? `PLAKA: ${invoice.plate}` : "",
    phoneNumber ? `TELEFON: ${phoneNumber}` : "",
  ].filter(Boolean).join(" | ");
  const isCompany = invoice.customerType === "company";

  return {
    uuid: invoice.uuid,
    documentNumber: "",
    date: portalDate(invoice.issueDate),
    time: portalTime(invoice.issueTime),
    invoiceType: portalInvoiceType(invoice.invoiceType),
    hangiTip: "5000/30000",
    currency: "TRY",
    currencyRate: "0",
    taxIDOrTRID: String(invoice.taxId || DEFAULT_TAX_ID),
    title: isCompany ? String(invoice.title || "") : "",
    name: isCompany ? "" : String(invoice.firstName || ""),
    surname: isCompany ? "" : String(invoice.lastName || ""),
    fullAddress: String(invoice.addressLine || `${invoice.district || ""} / ${invoice.city || ""}`).trim(),
    district: String(invoice.district || ""),
    city: String(invoice.city || ""),
    country: "Türkiye",
    phoneNumber,
    note,
    email: String(invoice.email || ""),
    taxOffice: String(invoice.taxOffice || ""),
    items: [{
      name: itemName,
      quantity,
      unitType: "C62",
      unitPrice: net / quantity,
      price: net,
      VATRate: Number(invoice.vatRate) || 0,
      VATAmount: vat,
    }],
    grandTotal: net,
    totalDiscount: 0,
    totalVAT: vat,
    grandTotalInclVAT: gross,
    paymentTotal: gross,
  };
}

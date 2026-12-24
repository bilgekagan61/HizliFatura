// Uygulama fatura verilerini GİB Portalının beklediği alanlara dönüştürür.
import { invoiceLines, invoiceNote } from '../public/js/invoice-details.js';

const DEFAULT_TAX_ID = "11111111111";

export function portalDate(value) {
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

// Portal aktarımından önce tamamlanması gereken firma ve fatura alanlarını kontrol eder.
export function validateGibDraft(invoice, firm, rules = null) {
  const errors = [];
  const issuerVkn = String(invoice.issuerVkn || firm?.vkn || "").replace(/\D/g, "");
  const addressRequired = rules?.adres?.shown && rules.adres.required;
  const phoneOpen = !rules || rules.telefon?.shown !== false;
  if (invoice.status !== "Hazır") errors.push("Fatura Hazır durumda değil");
  if (portalInvoiceType(invoice.invoiceType) === 'IADE') errors.push('İade faturasını ilgili fatura referansıyla e-Arşiv Portal üzerinden düzenleyin');
  if (!firm || invoice.issuerKey !== firm.key) errors.push("Faturayı kesen firma eşleşmiyor");
  if (issuerVkn.length !== 10) errors.push("Kesen firma VKN eksik veya hatalı");
  if (!(invoice.issuerTaxOffice || firm?.taxOffice)) errors.push("Kesen firma vergi dairesi eksik");
  if (!/^\d{10,11}$/.test(String(invoice.taxId || ""))) errors.push("Alıcı TC/VKN eksik veya hatalı");
  if (invoice.taxIdProvided === false && invoice.taxId === DEFAULT_TAX_ID && invoice.taxIdConfirmed !== true) errors.push("Alıcı TC/VKN mesajda bulunamadı ve 11111111111 kullanımı onaylanmadı");
  if (!customerName(invoice)) errors.push("Alıcı adı veya unvanı eksik");
  if (addressRequired && (!invoice.city || !invoice.district)) errors.push("Alıcı şehir veya ilçe bilgisi eksik");
  if (phoneOpen && invoice.phone && !/^05\d{9}$/.test(portalPhone(invoice.phone))) errors.push("Alıcı telefonu hatalı");
  if (invoiceLines(invoice).some((line) => !String(line.name ?? "").trim())) errors.push("Mal/Hizmet açıklaması eksik");
  if (!(Number(invoice.total) > 0) || !(Number(invoice.net) > 0)) errors.push("Fatura tutarı hatalı");
  return errors;
}

// Uygulamada kullanılan alanları Portal belge biçimine dönüştürür.
export function toGibPortalInvoice(invoice) {
  const details = invoice.portalDetails;
  const net = Number(invoice.net) || 0;
  const vat = Number(invoice.vat) || 0;
  const gross = Number(invoice.total) || 0;
  const isCompany = invoice.customerType === "company";

  return {
    uuid: invoice.uuid,
    documentNumber: "",
    date: portalDate(invoice.issueDate),
    time: portalTime(invoice.issueTime),
    invoiceType: portalInvoiceType(invoice.invoiceType),
    hangiTip: "5000/30000",
    currency: details?.currency || "TRY",
    currencyRate: details?.currencyRate ? String(details.currencyRate) : "0",
    dispatchNumber: details?.dispatchNumber || "",
    dispatchDate: portalDate(details?.dispatchDate || ""),
    taxIDOrTRID: String(invoice.taxId || DEFAULT_TAX_ID),
    title: isCompany ? String(invoice.title || "") : "",
    name: isCompany ? "" : String(invoice.firstName || ""),
    surname: isCompany ? "" : String(invoice.lastName || ""),
    fullAddress: String(invoice.addressLine || [invoice.district, invoice.city].filter(Boolean).join(" / ")).trim(),
    district: String(invoice.district || ""),
    city: String(invoice.city || ""),
    country: details?.country || "Türkiye",
    note: invoiceNote(invoice),
    email: String(invoice.email || ""),
    taxOffice: String(invoice.taxOffice || ""),
    items: invoiceLines(invoice).map((line) => {
      return {
        name: line.name,
        quantity: line.quantity,
        unitType: line.unit,
        unitPrice: line.unitPrice,
        lineAmount: line.lineAmount,
        price: line.net,
        discountRate: line.discountRate,
        discountAmount: line.discountAmount,
        VATRate: line.vatRate,
        VATAmount: line.vat,
      };
    }),
    lineTotal: details?.totals?.lineAmount ?? net,
    grandTotal: net,
    totalDiscount: details?.totals?.discountAmount ?? 0,
    totalVAT: vat,
    grandTotalInclVAT: gross,
    paymentTotal: gross,
  };
}

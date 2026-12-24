// Fatura notları, mal veya hizmet satırları, KDV toplamları ve Portal alanlarını işler.
export function invoiceEditRestriction(status) {
  return status === 'Hazır' || status === 'Kontrol'
    ? ''
    : 'Yalnızca “Hazır” veya “Kontrol” durumundaki faturalar düzenlenebilir.';
}

export const CURRENCIES = {
  TRY: 'Türk Lirası', USD: 'ABD Doları', EUR: 'Euro', GBP: 'İngiliz Sterlini',
  CHF: 'İsviçre Frangı', JPY: 'Japon Yeni', CAD: 'Kanada Doları', AUD: 'Avustralya Doları',
};

export const UNITS = {
  C62: 'Adet', KGM: 'Kilogram', GRM: 'Gram', LTR: 'Litre', MTR: 'Metre',
  MTK: 'Metrekare', MTQ: 'Metreküp', HUR: 'Saat', DAY: 'Gün', MON: 'Ay',
};

export const MAX_INVOICE_LINES = 25;

export function readInvoiceNote(value) {
  const references = { plate: '', phone: '' };
  const lines = [];
  for (const line of String(value ?? '').split(/\r?\n/)) {
    const match = line.match(/^\s*(plaka|telefon(?:\s+numarası)?)\s*:\s*(.*?)\s*$/iu);
    if (match) {
      const key = /^plaka$/i.test(match[1]) ? 'plate' : 'phone';
      references[key] = match[2];
    } else {
      lines.push(line);
    }
  }
  const compactPlate = references.plate.toLocaleUpperCase('tr-TR').replace(/\s+/g, '');
  if (/^\d{1,2}[A-ZÇĞİÖŞÜ]{1,3}\d{2,4}$/.test(compactPlate)) references.plate = compactPlate;
  const digits = references.phone.replace(/\D/g, '');
  if (/^(?:90|0)?5\d{9}$/.test(digits)) references.phone = `0${digits.slice(-10)}`;
  return { ...references, note: lines.join('\n').trim() };
}

// Fatura notunu ilgili ek bilgilerle birlikte görüntülenecek metne dönüştürür.
export function invoiceNote(invoice) {
  const saved = readInvoiceNote(invoice.note ?? invoice.portalDetails?.note);
  const plate = String(invoice.plate || saved.plate).trim();
  const phone = String(invoice.phone || saved.phone).trim();
  const phoneDigits = phone.replace(/\D/g, '');
  const displayPhone = /^(?:90|0)?5\d{9}$/.test(phoneDigits) ? `0${phoneDigits.slice(-10)}` : phone;
  const references = [plate && `PLAKA: ${plate}`, displayPhone && `TELEFON: ${displayPhone}`].filter(Boolean).join('\n');
  const note = saved.note.slice(0, Math.max(0, 2000 - (references ? references.length + 1 : 0))).trimEnd();
  return [note, references].filter(Boolean).join('\n');
}

export function roundAmount(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

// Hizmet satırının miktar, fiyat, iskonto, KDV ve toplam değerlerini hesaplar.
export function calculateInvoiceLine(line) {
  if (typeof line.grossInput === 'number') {
    const gross = roundAmount(line.grossInput);
    const net = roundAmount(gross / (1 + line.vatRate / 100));
    const lineAmount = roundAmount(net / (1 - line.discountRate / 100));
    return { lineAmount, discountAmount: roundAmount(lineAmount - net), net, vat: roundAmount(gross - net), gross };
  }
  const lineAmount = roundAmount(line.quantity * line.unitPrice);
  const discountAmount = roundAmount(lineAmount * line.discountRate / 100);
  const net = roundAmount(lineAmount - discountAmount);
  const vat = roundAmount(net * line.vatRate / 100);
  return { lineAmount, discountAmount, net, vat, gross: roundAmount(net + vat) };
}

// Tüm mal ve hizmet satırlarının tutarlarını fatura toplamında birleştirir.
export function totalsFromLines(lines) {
  const totals = { lineAmount: 0, discountAmount: 0, net: 0, vat: 0, gross: 0 };
  for (const line of lines) {
    const amounts = calculateInvoiceLine(line);
    for (const key of Object.keys(totals)) totals[key] = roundAmount(totals[key] + amounts[key]);
  }
  return totals;
}

export function unitPriceFromGross(gross, line) {
  const divisor = line.quantity * (1 - line.discountRate / 100) * (1 + line.vatRate / 100);
  return Number.isFinite(gross) && gross >= 0 && divisor > 0 ? (gross / divisor).toFixed(8) : '';
}

export function invoiceLines(invoice) {
  if (invoice.portalDetails?.items?.length) return invoice.portalDetails.items;
  const quantity = Number(invoice.quantity) || 1;
  const net = Number(invoice.net) || 0;
  const vat = Number(invoice.vat) || 0;
  const unit = Object.keys(UNITS).find((key) => UNITS[key] === invoice.unit) || 'C62';
  return [{ name: invoice.serviceName || '', quantity, unit, unitPrice: net / quantity,
    discountRate: 0, vatRate: Number(invoice.vatRate) || 0, lineAmount: net, discountAmount: 0,
    net, vat, gross: Number(invoice.total) || 0 }];
}

function boundedNumber(value, min, max) {
  if (value === '' || value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

function isoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

// Portal için gereken tarih, döviz, alıcı ve hizmet satırı bilgilerini doğrular.
export function validatePortalDetails(input) {
  const issues = [];
  const issue = (field, message) => issues.push({ field, message });
  const text = (value, limit) => String(value ?? '').trim().slice(0, limit);
  const source = input || {};
  const currency = source.currency;
  if (!Object.hasOwn(CURRENCIES, currency)) issue('currency', 'Geçerli bir para birimi seçin.');
  const currencyRate = currency === 'TRY' ? 0 : boundedNumber(source.currencyRate, 0.000001, 1e6);
  if (currencyRate === null) issue('currencyRate', 'Yabancı para birimi için pozitif döviz kuru girin.');
  const country = text(source.country, 100);
  if (!country) issue('country', 'Alıcının ülkesini seçin.');
  const issueTime = String(source.issueTime ?? '').trim();
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(issueTime)) issue('issueTime', 'Geçerli bir düzenlenme saati girin.');
  if (!['SATIŞ', 'İADE'].includes(source.invoiceType)) issue('invoiceType', 'Geçerli bir fatura tipi seçin.');
  const dispatchNumber = text(source.dispatchNumber, 50);
  const dispatchDate = String(source.dispatchDate ?? '').trim();
  if (dispatchDate && !dispatchNumber) issue('dispatchNumber', 'İrsaliye numarasını girin.');
  if (dispatchNumber && !isoDate(dispatchDate)) issue('dispatchDate', 'Geçerli bir irsaliye tarihi girin.');
  const items = Array.isArray(source.items) ? source.items : [];
  if (!items.length || items.length > MAX_INVOICE_LINES) issue('items', `Bir ila ${MAX_INVOICE_LINES} arasında mal/hizmet satırı girin.`);
  const normalizedItems = items.slice(0, MAX_INVOICE_LINES).map((item, index) => {
    const itemSource = item || {};
    const lineIssue = (field, message) => issue(`item-${index}-${field}`, `${index + 1}. satır: ${message}`);
    const name = text(itemSource.name, 250);
    const unit = itemSource.unit;
    const quantity = boundedNumber(itemSource.quantity, 0.000001, 1e6);
    const discountRate = boundedNumber(itemSource.discountRate, 0, 100);
    const vatRate = boundedNumber(itemSource.vatRate, 0, 100);
    const usesGross = itemSource.grossInput != null;
    const grossInput = usesGross ? boundedNumber(itemSource.grossInput, 0.01, 1e9) : null;
    const price = usesGross && grossInput !== null && quantity && discountRate !== null && vatRate !== null
      ? unitPriceFromGross(grossInput, { quantity, discountRate, vatRate }) : itemSource.unitPrice;
    const unitPrice = boundedNumber(price, 0.00000001, 1e9);
    if (!name) lineIssue('name', 'Mal veya hizmet adını girin.');
    if (!Object.hasOwn(UNITS, unit)) lineIssue('unit', 'Geçerli bir birim seçin.');
    if (quantity === null) lineIssue('quantity', 'Pozitif bir miktar girin.');
    if (usesGross && (grossInput === null || discountRate === 100)) lineIssue('grossInput', 'KDV dahil tutarı ve iskonto oranını kontrol edin.');
    else if (unitPrice === null) lineIssue('unitPrice', 'Pozitif bir birim fiyat girin.');
    if (discountRate === null) lineIssue('discountRate', 'İskonto oranı 0 ile 100 arasında olmalıdır.');
    if (vatRate === null) lineIssue('vatRate', 'KDV oranı 0 ile 100 arasında olmalıdır.');
    const line = { name, unit, quantity: quantity ?? 0, unitPrice: unitPrice ?? 0, discountRate: discountRate ?? 0, vatRate: vatRate ?? 0 };
    if (grossInput !== null && discountRate !== 100) line.grossInput = grossInput;
    return { ...line, ...calculateInvoiceLine(line) };
  });
  const totals = totalsFromLines(normalizedItems);
  if (totals.net <= 0 || totals.gross <= 0) issue('items', 'Matrah ve vergiler dahil toplam sıfırdan büyük olmalıdır.');
  const details = {
    currency, currencyRate, country, issueTime: issueTime.length === 5 ? `${issueTime}:00` : issueTime, invoiceType: source.invoiceType,
    addressLine: text(source.addressLine, 500), taxOffice: text(source.taxOffice, 100),
    dispatchNumber, dispatchDate, note: text(source.note, 2000), items: normalizedItems, totals,
  };
  return { details, issues };
}

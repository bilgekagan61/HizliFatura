// Toplu faturaların ön kontrolde filtrelenmesini, düzenlenmesini ve durum özetini sağlar.
import { DEFAULT_TAX_ID, api, calculateTotals, customerDisplayName, displayUpper, loadFirms } from './common.js';
import { detectPlate, normalizePhone, parseTurkishNumber, splitName } from './parse.js';
import { readInvoiceNote } from './invoice-details.js';

export async function loadBulkData() {
  const [firms, { invoices }] = await Promise.all([loadFirms(), api('/api/faturalar/toplu-kontrol')]);
  return { firms, invoices };
}

export function filterDrafts(drafts, filter) {
  if (filter === 'ready') return drafts.filter((draft) => !draft.warnings.length);
  if (filter === 'review') return drafts.filter((draft) => draft.warnings.length && !draft.duplicate);
  if (filter === 'duplicate') return drafts.filter((draft) => draft.duplicate);
  return drafts;
}

export function draftSummary(drafts) {
  return {
    total: drafts.length,
    ready: drafts.filter((draft) => !draft.warnings.length).length,
    review: drafts.filter((draft) => draft.warnings.length && !draft.duplicate).length,
    duplicate: drafts.filter((draft) => draft.duplicate).length,
    selected: drafts.filter((draft) => draft.selected && !draft.duplicate).length,
  };
}

export function reviewAmount(value) {
  const text = String(value ?? '').trim().replace(/\s*(?:TL|₺)\s*$/i, '').trim();
  // Negatif tutarları veya metinleri sessizce pozitif bir sayıya dönüştürme.
  if (!/^\d+(?:[.,]\d+)*$/.test(text)) return NaN;
  if (!/^\d+$/.test(text)
      && !/^\d+[.,]\d{1,2}$/.test(text)
      && !/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(text)
      && !/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(text)) return NaN;
  return parseTurkishNumber(text);
}

export function applyDraftEdits(draft, values) {
  const next = { ...draft };
  const previousName = customerDisplayName(draft);
  const has = (key) => Object.hasOwn(values, key);
  if (has('issuerKey')) {
    next.issuerKey = String(values.issuerKey);
    // Faturayı kesen firma değiştiğinde önceki firmanın bilgilerini temizle.
    for (const field of ['issuerName', 'issuerVkn', 'issuerTaxOffice', 'issuerAddress']) delete next[field];
  }
  if (has('issueDate')) next.issueDate = String(values.issueDate);
  if (has('taxId')) {
    const raw = String(values.taxId).replace(/\s/g, '');
    next.taxId = raw || DEFAULT_TAX_ID;
    next.taxIdProvided = Boolean(raw) && raw !== DEFAULT_TAX_ID;
    next.taxIdConfirmed = has('taxIdConfirmed') ? Boolean(values.taxIdConfirmed) : raw === DEFAULT_TAX_ID;
    if (!has('customerType')) {
      if (/^\d{10}$/.test(raw)) next.customerType = 'company';
      else if (/^\d{11}$/.test(raw)) next.customerType = 'person';
    }
  }
  if (has('customerType')) next.customerType = values.customerType === 'company' ? 'company' : 'person';
  if (has('customerName') || next.customerType !== draft.customerType) {
    const name = displayUpper(has('customerName') ? values.customerName : previousName);
    if (next.customerType === 'company') {
      next.title = name;
      next.firstName = '';
      next.lastName = '';
    } else {
      Object.assign(next, splitName(name));
      next.title = '';
    }
  }
  if (has('total')) {
    const total = reviewAmount(values.total);
    next.total = total;
    next.totalInput = Number.isFinite(total) ? undefined : String(values.total);
    const totals = calculateTotals(Number.isFinite(total) ? total : 0, next.vatRate);
    next.net = totals.net;
    next.vat = totals.vat;
  }
  for (const field of ['city', 'district', 'salesChannel']) {
    if (has(field)) next[field] = displayUpper(values[field]);
  }
  if (has('city') || has('district')) next.addressDetected = Boolean(next.city && next.district);
  if (has('serviceName')) next.serviceName = String(values.serviceName).trim();
  if (has('phone')) {
    const raw = String(values.phone).trim();
    next.phone = normalizePhone(raw.replace(/\D/g, '')) || raw;
  }
  if (has('plate')) {
    const raw = displayUpper(values.plate).replace(/\s/g, '');
    next.plate = detectPlate([raw]) || raw;
  }
  if (has('note')) Object.assign(next, readInvoiceNote(values.note));
  next.sourceWarnings = (draft.sourceWarnings || []).filter((warning) => {
    if (has('issueDate') && warning === 'Zaman damgası kontrol et') return false;
    if ((has('phone') || has('note')) && warning === 'Telefon kontrol et') return false;
    if ((has('plate') || has('note')) && warning === 'Plaka kontrol et') return false;
    return true;
  });
  return next;
}

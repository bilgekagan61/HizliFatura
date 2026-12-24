// Manuel fatura formunu, firma bilgilerini, hizmet satırlarını ve kaydetme akışını yönetir.
import {
  DEFAULT_TAX_ID,
  DEFAULT_VAT_RATE,
  api,
  buildInvoiceRecord,
  displayUpper,
  escapeHtml,
  formatCurrency,
  issuerDetailsFromFirm,
  loadFirms,
  localDateValue,
  currentTime,
  requireSession,
} from "./common.js";
import { createInvoiceSubmission } from './invoice-submission.js';
import { fieldsForInvoiceWarning } from './invoice-validation.js';
import { CURRENCIES, invoiceEditRestriction, invoiceLines, invoiceNote, MAX_INVOICE_LINES, readInvoiceNote, UNITS, validatePortalDetails } from './invoice-details.js';
import { fieldRulesOf } from "./fields.js";
import { setParserFirms, validateDraft } from "./parse.js";

let firms = [];
let editingInvoice = null;
let saving = false;
let loaded = false;
let validationShown = false;
const touchedFields = new Set();
const submitInvoice = createInvoiceSubmission({ request: api, makeRecord: buildInvoiceRecord });

const form = document.querySelector("#manualForm");
const firmSelect = document.querySelector("#manualFirmSelect");
const linesBox = document.querySelector('#manualLines');
const addLineButton = document.querySelector('#manualAddLine');

function optionsFrom(values, selected) {
  return Object.entries(values).map(([key, label]) => `<option value="${key}"${key === selected ? ' selected' : ''}>${label}</option>`).join('');
}

function newLine() {
  return { name: '', quantity: 1, unit: 'C62', vatRate: DEFAULT_VAT_RATE, discountRate: 0 };
}

// Mal veya hizmet satırlarının giriş alanlarını ve toplamlarını formda oluşturur.
function renderLines(items) {
  linesBox.innerHTML = items.map((item, index) => {
    const name = (field) => `item-${index}-${field}`;
    const number = (field, label, value, attrs = '') => `<label><span>${label}</span><input name="${name(field)}" data-line-field="${field}" type="number" value="${escapeHtml(value ?? '')}" ${attrs} /></label>`;
    return `<div class="manual__line" data-invoice-line data-price-source="${item.grossInput == null ? 'unit' : 'gross'}">
      <div class="manual__line-head"><span>Satır ${index + 1}</span><button type="button" data-remove-line aria-label="${index + 1}. satırı sil"${items.length === 1 ? ' disabled' : ''}>Satırı sil</button></div>
      <div class="form__grid">
        <label class="u-span-2"><span>Mal/Hizmet *</span><input name="${name('name')}" data-line-field="name" maxlength="250" value="${escapeHtml(item.name || '')}" required /></label>
        ${number('quantity', 'Miktar *', item.quantity, 'min="0.000001" step="any" required')}
        <label><span>Birim *</span><select name="${name('unit')}" data-line-field="unit">${optionsFrom(UNITS, item.unit)}</select></label>
        ${number('unitPrice', 'Birim Fiyat (KDV hariç)', item.unitPrice, 'min="0" step="any"')}
        ${number('grossInput', 'KDV Dahil Satır Toplamı', item.grossInput, 'min="0" step="0.01"')}
        ${number('discountRate', 'İskonto Oranı (%)', item.discountRate, 'min="0" max="100" step="any" required')}
        ${number('vatRate', 'KDV Oranı (%)', item.vatRate, 'min="0" max="100" step="any" list="manualVatRates" required')}
        <div class="manual__line-totals u-span-2">
          <div><span>Mal/Hizmet Tutarı</span><strong data-line-total="lineAmount"></strong></div>
          <div><span>İskonto Tutarı</span><strong data-line-total="discountAmount"></strong></div>
          <div><span>KDV Tutarı</span><strong data-line-total="vat"></strong></div>
        </div>
      </div>
    </div>`;
  }).join('');
  addLineButton.disabled = items.length >= MAX_INVOICE_LINES;
}

function readLines() {
  return [...linesBox.querySelectorAll('[data-invoice-line]')].map((row) => {
    const data = Object.fromEntries([...row.querySelectorAll('[data-line-field]')].map((field) => [field.dataset.lineField, field.value]));
    if (row.dataset.priceSource === 'unit') delete data.grossInput;
    return data;
  });
}

function updateDocumentFields() {
  const rate = form.elements.currencyRate;
  rate.disabled = form.elements.currency.value === 'TRY';
  rate.required = !rate.disabled;
  if (rate.disabled) rate.value = '0';
  else if (rate.value === '0') rate.value = '';
  document.querySelector('#manualReturnInfo').classList.toggle('is-hidden', form.elements.invoiceType.value !== 'İADE');
}

function selectedFirm() {
  return firms.find((firm) => firm.key === firmSelect.value) || null;
}

function renderFirmOptions() {
  const current = firmSelect.value;
  const saved = firms.filter((firm) => firm.id);
  firmSelect.innerHTML = saved.map((firm) => `<option value="${escapeHtml(firm.key)}">${escapeHtml(firm.name)}</option>`).join("");
  if (current && saved.some((firm) => firm.key === current)) firmSelect.value = current;
}

function applySectorFields() {
  const rules = fieldRulesOf(selectedFirm());
  document.querySelectorAll("[data-sector]").forEach((node) => {
    const rule = rules[node.dataset.sector];
    const shown = Boolean(rule?.shown);
    node.classList.toggle("is-hidden", !shown);
    node.querySelectorAll("input, select, textarea").forEach((input) => {
      input.disabled = !shown;
    });
    const caption = node.querySelector("span");
    if (caption && !caption.dataset.baseLabel) caption.dataset.baseLabel = caption.textContent;
    if (caption) caption.textContent = rule?.required ? `${caption.dataset.baseLabel} *` : caption.dataset.baseLabel;
  });
}

// Seçilen firmanın kayıtlı kesici bilgilerini manuel forma aktarır.
function updateIssuerFields() {
  const details = issuerDetailsFromFirm(selectedFirm() || {});
  form.elements.issuerName.value = details.issuerName;
  form.elements.issuerVkn.value = details.issuerVkn;
  form.elements.issuerTaxOffice.value = details.issuerTaxOffice;
  form.elements.issuerAddress.value = details.issuerAddress;
  const firm = selectedFirm();
  document.querySelector('#manualFirmEditLink').href = firm?.id ? `firms.html#firma-${encodeURIComponent(firm.id)}` : 'firms.html';
  applySectorFields();
}

function setCustomerType(type) {
  form.elements.customerType.value = type;
  document.querySelectorAll(".switcher [data-customer-type]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.customerType === type);
  });
  document.querySelectorAll(".manual__person").forEach((node) => node.classList.toggle("is-hidden", type !== "person"));
  document.querySelectorAll(".manual__company").forEach((node) => node.classList.toggle("is-hidden", type !== "company"));
}

// Formdaki satırlardan matrah, iskonto, KDV ve ödenecek tutarı hesaplar.
function updateTotals(data = Object.fromEntries(new FormData(form))) {
  const result = validatePortalDetails({ ...data, items: readLines() });
  const { items, totals, currency } = result.details;
  const format = (value) => formatCurrency(value, currency);
  for (const [key, field] of Object.entries({ lineAmount: 'manualLineTotal', discountAmount: 'manualDiscount',
    net: 'manualNet', vat: 'manualVat', gross: 'manualGross', payable: 'manualPayable' })) {
    document.getElementById(field).textContent = format(totals[key === 'payable' ? 'gross' : key]);
  }
  [...linesBox.children].forEach((row, index) => {
    const line = items[index];
    if (row.dataset.priceSource === 'gross') row.querySelector('[data-line-field="unitPrice"]').value = line.unitPrice || '';
    else row.querySelector('[data-line-field="grossInput"]').value = line.gross || '';
    row.querySelectorAll('[data-line-total]').forEach((node) => { node.textContent = format(line[node.dataset.lineTotal]); });
  });
  return result;
}

function fillInvoice(invoice) {
  const details = {
    issuerName: invoice.issuerName,
    issuerVkn: invoice.issuerVkn,
    issuerTaxOffice: invoice.issuerTaxOffice,
    issuerAddress: invoice.issuerAddress,
  };
  const values = {
    issueDate: invoice.issueDate,
    issueTime: invoice.issueTime,
    issuerKey: invoice.issuerKey,
    ...details,
    invoiceType: invoice.invoiceType,
    taxId: invoice.taxId,
    title: invoice.title,
    firstName: invoice.firstName,
    lastName: invoice.lastName,
    taxOffice: invoice.taxOffice,
    city: invoice.city,
    district: invoice.district,
    currency: invoice.portalDetails?.currency || 'TRY',
    currencyRate: invoice.portalDetails?.currencyRate || '0',
    country: invoice.portalDetails?.country || 'Türkiye',
    addressLine: invoice.portalDetails?.addressLine || invoice.addressLine,
    dispatchNumber: invoice.portalDetails?.dispatchNumber,
    dispatchDate: invoice.portalDetails?.dispatchDate,
    note: invoiceNote(invoice),
    salesChannel: invoice.salesChannel,
  };
  Object.entries(values).forEach(([name, value]) => {
    if (form.elements[name]) form.elements[name].value = value ?? "";
  });
  const items = invoiceLines(invoice);
  if (!invoice.portalDetails?.items?.length) items[0].grossInput = Number(invoice.total) || undefined;
  renderLines(items);
  updateDocumentFields();
  setCustomerType(invoice.customerType || "person");
  document.querySelector("#manualSubmitLabel").textContent = "Taslağı Güncelle";
  updateIssuerFields();
  updateTotals();
}

// Form alanlarını okuyarak doğrulanabilir fatura taslağı nesnesi oluşturur.
function readDraft() {
  const data = Object.fromEntries(new FormData(form).entries());
  const rules = fieldRulesOf(selectedFirm());
  const taxId = data.taxId?.trim() || DEFAULT_TAX_ID;
  const noteFields = readInvoiceNote(data.note);
  const { details, issues } = updateTotals({ ...data, note: noteFields.note });
  const { totals, items } = details;
  const firstLine = items[0] || {};
  const city = rules.adres.shown ? displayUpper(data.city) : "";
  const district = rules.adres.shown ? displayUpper(data.district) : "";
  const draft = {
    issueDate: data.issueDate,
    issueTime: data.issueTime,
    invoiceType: data.invoiceType,
    issuerKey: data.issuerKey,
    issuerName: data.issuerName,
    issuerVkn: data.issuerVkn,
    issuerTaxOffice: data.issuerTaxOffice,
    issuerAddress: data.issuerAddress,
    customerType: data.customerType,
    taxId,
    taxIdProvided: taxId !== DEFAULT_TAX_ID,
    taxIdConfirmed: taxId === DEFAULT_TAX_ID,
    title: displayUpper(data.title),
    firstName: displayUpper(data.firstName),
    lastName: displayUpper(data.lastName),
    taxOffice: displayUpper(data.taxOffice),
    city,
    district,
    addressDetected: Boolean(city && district),
    serviceName: firstLine.name || "",
    salesChannel: rules.satis_kanali.shown ? displayUpper(data.salesChannel) : "",
    quantity: firstLine.quantity,
    unit: UNITS[firstLine.unit] || "Adet",
    total: totals.gross,
    vatRate: firstLine.vatRate,
    net: totals.net,
    vat: totals.vat,
    ...noteFields,
    warnings: [],
    raw: editingInvoice?.raw || "",
    sourceType: editingInvoice?.sourceType || "manuel",
    portalDetails: details,
  };
  setParserFirms(firms);
  draft.warnings = validateDraft(draft);
  return { draft, issues };
}

// Fatura ve Portal alan uyarılarını ilgili form alanlarında gösterir.
function showValidation({ draft, issues: portalIssues }) {
  form.querySelectorAll('[data-manual-error]').forEach((node) => node.remove());
  for (const field of form.elements) {
    if (!field.name) continue;
    field.removeAttribute('aria-invalid');
    const description = (field.getAttribute('aria-describedby') || '').split(' ').filter((id) => id && !id.startsWith('manual-error-'));
    if (description.length) field.setAttribute('aria-describedby', description.join(' '));
    else field.removeAttribute('aria-describedby');
  }
  const nativeIssues = [...form.elements].filter((field) => field.willValidate && !field.validity.valid)
    .map((field) => {
      const label = field.closest('label')?.querySelector('span')?.textContent || 'Bu alan';
      const message = field.validity.valueMissing ? `${label} alanını doldurun.`
        : field.validity.rangeUnderflow ? `${label} en az ${field.min} olmalıdır.`
        : field.validity.rangeOverflow ? `${label} en fazla ${field.max} olmalıdır.`
        : `${label} alanına geçerli bir değer girin.`;
      return { fields: [field.name], message, blocking: true };
    });
  const blockingIssues = [...nativeIssues, ...portalIssues.filter(({ field }) => !nativeIssues.some((item) => item.fields[0] === field))
    .map(({ field, message }) => ({ fields: [field], message, blocking: true }))];
  const issues = [...blockingIssues, ...draft.warnings.filter((message) => !portalIssues.length || !message.includes('Tutar'))
    .map((message) => ({ fields: fieldsForInvoiceWarning(message).map((field) => ({ serviceName: 'item-0-name', total: 'item-0-unitPrice', plate: 'note', phone: 'note' })[field] || field), message, blocking: false }))];
  for (const issue of issues) {
    for (const name of issue.fields) {
      const field = form.elements[name];
      if (!field || field.disabled || (!validationShown && !touchedFields.has(name)) || field.closest('.is-hidden')) continue;
      const id = `manual-error-${name}`;
      if (document.getElementById(id)) continue;
      const node = document.createElement('small');
      node.id = id;
      node.dataset.manualError = 'true';
      node.className = 'manual__field-warning';
      node.textContent = issue.message;
      field.closest('label')?.append(node);
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', `${field.getAttribute('aria-describedby') || ''} ${id}`.trim());
    }
  }
  const summary = document.querySelector('#manualValidation');
  summary.hidden = !validationShown || !issues.length;
  const list = document.querySelector('#manualValidationList');
  list.replaceChildren();
  if (!summary.hidden) {
    document.querySelector('#manualValidationHint').textContent = blockingIssues.length
      ? 'Kaydetmeden önce gerekli alanları düzeltin.'
      : 'Bu bilgilerle kayıt Kontrol durumunda saklanır. Alanları düzeltebilir veya aşağıdan onay vererek taslağı kaydedebilirsiniz.';
    for (const issue of issues) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = issue.message;
      button.addEventListener('click', () => (form.elements[issue.fields[0]] || linesBox.querySelector('input'))?.focus());
      item.append(button);
      list.append(item);
    }
  }
  document.querySelector('#manualReviewConsent').hidden = !validationShown || !draft.warnings.length || blockingIssues.length > 0;
  document.querySelector('#manualSubmitLabel').textContent = draft.warnings.length && validationShown
    ? editingInvoice ? 'Kontrol Taslağını Güncelle' : 'Kontrol Taslağını Kaydet'
    : editingInvoice ? 'Taslağı Güncelle' : 'Taslağı Kaydet';
  return blockingIssues;
}

// Formu doğrular, kayıt isteğini gönderir ve kaydetme sonucunu kullanıcıya bildirir.
async function saveInvoice(event) {
  event.preventDefault();
  if (saving || !loaded) return;
  validationShown = true;
  const state = readDraft();
  const { draft } = state;
  const blocking = showValidation(state);
  const status = document.querySelector('#manualStatus');
  status.textContent = '';
  if (blocking.length) {
    document.querySelector('#manualValidation').focus();
    return;
  }
  if (draft.warnings.length && !form.elements.acceptReview.checked) {
    status.textContent = 'Uyarıları düzeltin veya kontrol bekleyen taslak olarak kaydetmeyi onaylayın.';
    document.querySelector('#manualValidation').focus();
    return;
  }
  saving = true;
  form.inert = true;
  form.setAttribute('aria-busy', 'true');
  document.querySelector('#manualSubmitBtn').disabled = true;
  document.querySelector('#manualSubmitLabel').textContent = 'Kaydediliyor…';
  let completed = false;
  try {
    const result = await submitInvoice(draft, editingInvoice);
    if (result.ignored) return;
    completed = true;
    const params = new URLSearchParams({ saved: result.updated ? 'updated' : 'created', date: draft.issueDate });
    if (result.invoice?.status === 'Kontrol' || draft.warnings.length) params.set('review', '1');
    location.assign(`archive.html?${params}`);
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Fatura kaydedilemedi. Bilgileriniz korundu; tekrar deneyin.';
  } finally {
    if (!completed) {
      saving = false;
      form.inert = false;
      form.setAttribute('aria-busy', 'false');
      document.querySelector('#manualSubmitBtn').disabled = false;
      showValidation(state);
    }
  }
}

const user = await requireSession();
if (user) {
  form.inert = true;
  form.elements.currency.innerHTML = optionsFrom(CURRENCIES, 'TRY');
  form.elements.issueDate.value = localDateValue();
  form.elements.issueTime.value = currentTime();
  renderLines([newLine()]);
  updateDocumentFields();
  try {
    const editId = new URLSearchParams(location.search).get("id");
    const [loadedFirms, edit] = await Promise.all([
      loadFirms(),
      editId ? api(`/api/faturalar/${encodeURIComponent(editId)}`) : null,
    ]);
    firms = loadedFirms;
    setParserFirms(firms);
    renderFirmOptions();
    updateIssuerFields();
    if (editId) {
      editingInvoice = edit?.invoice || null;
      if (!editingInvoice) throw new Error('Düzenlenecek fatura bulunamadı. Faturalar ekranına dönüp kaydı yeniden açın.');
      const restriction = invoiceEditRestriction(editingInvoice.status);
      if (restriction) throw new Error(restriction);
      fillInvoice(editingInvoice);
    }
    loaded = true;
  } catch (error) {
    document.querySelector('#manualStatus').textContent = error instanceof Error ? error.message : 'Fatura formu yüklenemedi. Sayfayı yenileyerek tekrar deneyin.';
  }
  form.inert = false;
  document.querySelector('#manualSubmitBtn').disabled = !loaded;
  firmSelect.addEventListener("change", () => {
    updateIssuerFields();
    form.elements.acceptReview.checked = false;
    if (validationShown) showValidation(readDraft());
  });
  form.addEventListener('input', (event) => {
    if (event.target.name !== 'acceptReview') form.elements.acceptReview.checked = false;
    if (['currency', 'invoiceType'].includes(event.target.name)) updateDocumentFields();
    const line = event.target.closest('[data-invoice-line]');
    if (line && event.target.dataset.lineField === 'grossInput') line.dataset.priceSource = 'gross';
    if (line && event.target.dataset.lineField === 'unitPrice') line.dataset.priceSource = 'unit';
    if (validationShown) showValidation(readDraft());
    else updateTotals();
  });
  addLineButton.addEventListener('click', () => {
    const items = readLines();
    if (items.length >= MAX_INVOICE_LINES) return;
    form.elements.acceptReview.checked = false;
    renderLines([...items, newLine()]);
    showValidation(readDraft());
    linesBox.lastElementChild.querySelector('input').focus();
  });
  linesBox.addEventListener('click', (event) => {
    const remove = event.target.closest('[data-remove-line]');
    const items = readLines();
    if (!remove || items.length <= 1) return;
    const index = [...linesBox.children].indexOf(remove.closest('[data-invoice-line]'));
    if (index < 0) return;
    items.splice(index, 1);
    form.elements.acceptReview.checked = false;
    renderLines(items);
    showValidation(readDraft());
    linesBox.children[Math.min(index, items.length - 1)].querySelector('input').focus();
  });
  document.querySelector('#manualClearBtn').addEventListener('click', () => {
    const firmKey = firmSelect.value;
    validationShown = false;
    touchedFields.clear();
    form.reset();
    if (editingInvoice) fillInvoice(editingInvoice);
    else {
      firmSelect.value = firmKey;
      form.elements.issueDate.value = localDateValue();
      form.elements.issueTime.value = currentTime();
      updateDocumentFields();
      updateIssuerFields();
      setCustomerType('person');
      renderLines([newLine()]);
    }
    document.querySelector('#manualStatus').textContent = '';
    showValidation(readDraft());
  });
  form.addEventListener('focusout', (event) => {
    if (saving || !event.target.name || event.target.name === 'acceptReview') return;
    touchedFields.add(event.target.name);
    showValidation(readDraft());
  });
  form.addEventListener("submit", (event) => {
    void saveInvoice(event);
  });
  document.querySelectorAll(".switcher [data-customer-type]").forEach((button) => {
    button.addEventListener("click", () => {
      setCustomerType(button.dataset.customerType);
      form.elements.acceptReview.checked = false;
      if (validationShown) showValidation(readDraft());
    });
  });
  updateTotals();
}

import {
  DEFAULT_TAX_ID,
  DEFAULT_VAT_RATE,
  api,
  buildInvoiceRecord,
  calculateTotals,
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
import { fieldRulesOf } from "./fields.js";
import { normalizePhone, setParserFirms, validateDraft } from "./parse.js";

let firms = [];
let editingInvoice = null;
let saving = false;
let loaded = false;
let validationShown = false;
const touchedFields = new Set();
const submitInvoice = createInvoiceSubmission({ request: api, makeRecord: buildInvoiceRecord });

const form = document.querySelector("#manualForm");
const firmSelect = document.querySelector("#manualFirmSelect");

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

function updateIssuerFields() {
  const details = issuerDetailsFromFirm(selectedFirm() || {});
  form.issuerName.value = details.issuerName;
  form.issuerVkn.value = details.issuerVkn;
  form.issuerTaxOffice.value = details.issuerTaxOffice;
  form.issuerAddress.value = details.issuerAddress;
  const firm = selectedFirm();
  document.querySelector('#manualFirmEditLink').href = firm?.id ? `firms.html#firma-${encodeURIComponent(firm.id)}` : 'firms.html';
  applySectorFields();
}

function setCustomerType(type) {
  form.customerType.value = type;
  document.querySelectorAll(".switcher [data-customer-type]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.customerType === type);
  });
  document.querySelectorAll(".manual__person").forEach((node) => node.classList.toggle("is-hidden", type !== "person"));
  document.querySelectorAll(".manual__company").forEach((node) => node.classList.toggle("is-hidden", type !== "company"));
}

function updateTotals() {
  const totals = calculateTotals(form.total.value, form.vatRate.value || DEFAULT_VAT_RATE);
  document.querySelector("#manualNet").textContent = formatCurrency(totals.net);
  document.querySelector("#manualVat").textContent = formatCurrency(totals.vat);
  document.querySelector("#manualGross").textContent = formatCurrency(totals.gross);
  return totals;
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
    serviceName: invoice.serviceName,
    quantity: invoice.quantity,
    unit: invoice.unit,
    total: invoice.total,
    vatRate: invoice.vatRate,
    plate: invoice.plate,
    phone: invoice.phone,
    salesChannel: invoice.salesChannel,
  };
  Object.entries(values).forEach(([name, value]) => {
    if (form.elements[name]) form.elements[name].value = value ?? "";
  });
  setCustomerType(invoice.customerType || "person");
  document.querySelector("#manualSubmitLabel").textContent = "Taslağı Güncelle";
  updateIssuerFields();
  updateTotals();
}

function readDraft() {
  const data = Object.fromEntries(new FormData(form).entries());
  const rules = fieldRulesOf(selectedFirm());
  const taxId = data.taxId?.trim() || DEFAULT_TAX_ID;
  const totals = updateTotals();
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
    serviceName: rules.hizmet.shown ? (data.serviceName || "").trim() : "",
    salesChannel: rules.satis_kanali.shown ? displayUpper(data.salesChannel) : "",
    quantity: Number(data.quantity),
    unit: data.unit || "Adet",
    total: totals.gross,
    vatRate: Number(data.vatRate),
    net: totals.net,
    vat: totals.vat,
    plate: rules.plaka.shown ? displayUpper(data.plate) : "",
    phone: rules.telefon.shown ? (normalizePhone(String(data.phone || "").replace(/\D/g, "")) || data.phone || "") : "",
    warnings: [],
    raw: editingInvoice?.raw || "",
    sourceType: editingInvoice?.sourceType || "manuel",
  };
  setParserFirms(firms);
  draft.warnings = validateDraft(draft);
  return draft;
}

function showValidation(draft) {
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
  const issues = [...nativeIssues, ...draft.warnings.map((message) => ({ fields: fieldsForInvoiceWarning(message), message, blocking: false }))];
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
    document.querySelector('#manualValidationHint').textContent = nativeIssues.length
      ? 'Kaydetmeden önce gerekli alanları düzeltin.'
      : 'Bu bilgilerle kayıt Kontrol durumunda saklanır. Alanları düzeltebilir veya aşağıdan onay vererek taslağı kaydedebilirsiniz.';
    for (const issue of issues) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = issue.message;
      button.addEventListener('click', () => form.elements[issue.fields[0]]?.focus());
      item.append(button);
      list.append(item);
    }
  }
  document.querySelector('#manualReviewConsent').hidden = !validationShown || !draft.warnings.length || nativeIssues.length > 0;
  document.querySelector('#manualSubmitLabel').textContent = draft.warnings.length && validationShown
    ? editingInvoice ? 'Kontrol Taslağını Güncelle' : 'Kontrol Taslağını Kaydet'
    : editingInvoice ? 'Taslağı Güncelle' : 'Taslağı Kaydet';
  return nativeIssues;
}

async function saveInvoice(event) {
  event.preventDefault();
  if (saving || !loaded) return;
  validationShown = true;
  const draft = readDraft();
  const blocking = showValidation(draft);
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
      showValidation(draft);
    }
  }
}

const user = await requireSession();
if (user) {
  form.inert = true;
  form.issueDate.value = localDateValue();
  form.issueTime.value = currentTime();
  try {
    firms = await loadFirms();
    setParserFirms(firms);
    renderFirmOptions();
    updateIssuerFields();
    const editId = new URLSearchParams(location.search).get("id");
    if (editId) {
      const payload = await api("/api/faturalar");
      editingInvoice = (payload.invoices || []).find((invoice) => invoice.id === editId) || null;
      if (!editingInvoice) throw new Error('Düzenlenecek fatura bulunamadı. Faturalar ekranına dönüp kaydı yeniden açın.');
      else if (!["Hazır", "Kontrol"].includes(editingInvoice.status)) {
        throw new Error('Gönderim kuyruğundaki veya resmi kesilmiş faturalar düzenlenemez.');
      } else fillInvoice(editingInvoice);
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
    updateTotals();
    if (validationShown) showValidation(readDraft());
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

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
  scheduleFirmSave,
  toast,
} from "./common.js";
import { fieldRulesOf } from "./fields.js";
import { normalizePhone, setParserFirms, validateDraft } from "./parse.js";

let firms = [];
let editingInvoice = null;

const form = document.querySelector("#manualForm");
const firmSelect = document.querySelector("#manualFirmSelect");

function selectedFirm() {
  return firms.find((firm) => firm.key === firmSelect.value) || firms.find((firm) => firm.id) || null;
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
  applySectorFields();
}

function syncIssuerFirm() {
  const firm = selectedFirm();
  if (!firm?.key) return;
  const vkn = form.issuerVkn.value.replace(/\D/g, "").slice(0, 10);
  firm.title = displayUpper(form.issuerName.value);
  firm.vkn = vkn;
  firm.taxOffice = displayUpper(form.issuerTaxOffice.value);
  firm.address = displayUpper(form.issuerAddress.value);
  form.issuerVkn.value = vkn;
  scheduleFirmSave(firm);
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
  document.querySelector("#manualSubmitLabel").textContent = "Faturayı Güncelle";
  applySectorFields();
  updateTotals();
}

async function saveInvoice(event) {
  event.preventDefault();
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
    quantity: Number(data.quantity) || 1,
    unit: data.unit || "Adet",
    total: totals.gross,
    vatRate: Number(data.vatRate) || DEFAULT_VAT_RATE,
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
  syncIssuerFirm();
  try {
    if (editingInvoice) {
      await api(`/api/faturalar/${editingInvoice.id}`, {
        method: "PUT",
        body: JSON.stringify({ ...editingInvoice, ...draft }),
      });
      toast("Fatura taslağı güncellendi.");
    } else {
      const invoices = (await api("/api/faturalar")).invoices || [];
      await api("/api/faturalar", {
        method: "POST",
        body: JSON.stringify({ invoices: [buildInvoiceRecord(draft, invoices)] }),
      });
      toast("Fatura taslağı kaydedildi.");
    }
    location.href = "archive.html";
  } catch (error) {
    toast(error instanceof Error ? error.message : "Fatura kaydedilemedi.");
  }
}

const user = await requireSession();
if (user) {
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
      if (!editingInvoice) toast("Düzenlenecek fatura bulunamadı.");
      else if (!["Hazır", "Kontrol"].includes(editingInvoice.status)) {
        toast("Gönderim kuyruğundaki veya resmi kesilmiş faturalar düzenlenemez.");
        editingInvoice = null;
      } else fillInvoice(editingInvoice);
    }
  } catch (error) {
    toast(error instanceof Error ? error.message : "Fatura formu yüklenemedi.");
  }
  firmSelect.addEventListener("change", updateIssuerFields);
  ["issuerName", "issuerVkn", "issuerTaxOffice", "issuerAddress"].forEach((name) => {
    form.elements[name].addEventListener("input", syncIssuerFirm);
  });
  form.addEventListener("input", updateTotals);
  form.addEventListener("submit", (event) => {
    void saveInvoice(event);
  });
  document.querySelectorAll(".switcher [data-customer-type]").forEach((button) => {
    button.addEventListener("click", () => setCustomerType(button.dataset.customerType));
  });
  updateTotals();
}

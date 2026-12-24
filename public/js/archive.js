// Fatura arşivini, seçimleri, Portal aktarımını, silmeyi ve dışa aktarmayı yönetir.
import { blankClosedFields, fieldRulesOf } from "./fields.js";
import { archiveSelection } from "./archive-selection.js";
import { CURRENCIES, invoiceEditRestriction, invoiceLines, invoiceNote, UNITS } from './invoice-details.js';
import {
  DEFAULT_TAX_ID,
  api,
  csvEscape,
  customerDisplayName,
  escapeHtml,
  fillStatusStrip,
  formatCurrency,
  formatDate,
  formatMoney,
  issuerDetailsFromDraft as draftIssuerDetails,
  loadFirms,
  localDateValue,
  paintIcons,
  requireSession,
  showNotice,
  slug,
  toast,
} from "./common.js";

let firms = [];
let invoices = [];
let selectedInvoiceIds = new Set();
let activeInvoiceId = null;
let requestedInvoiceId = "";
let pinnedInvoice = null;
let pendingGibInvoiceIds = [];
let gibPortalEnvironment = "TEST";
let gibProductionEnabled = false;
let gibOperation = "draft";
let appliedArchiveFilters = new URLSearchParams();
let archiveRequestId = 0;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const nodes = {
  archiveStartDate: document.querySelector("#archiveStartDate"),
  archiveEndDate: document.querySelector("#archiveEndDate"),
  archiveDateError: document.querySelector("#archiveDateError"),
  archiveFirmFilter: document.querySelector("#archiveFirmFilter"),
  archiveStatusFilter: document.querySelector("#archiveStatusFilter"),
  archiveSearch: document.querySelector("#archiveSearch"),
  exportCsvBtn: document.querySelector("#exportCsvBtn"),
  deleteSelectedBtn: document.querySelector("#deleteSelectedBtn"),
  deleteSelectedLabel: document.querySelector("#deleteSelectedLabel"),
  queueSelectedBtn: document.querySelector("#queueSelectedBtn"),
  queueSelectedLabel: document.querySelector("#queueSelectedLabel"),
  verifyIssuedBtn: document.querySelector("#verifyIssuedBtn"),
  selectAllInvoices: document.querySelector("#selectAllInvoices"),
  invoiceTableBody: document.querySelector("#invoiceTableBody"),
  archiveSummary: document.querySelector("#archiveSummary"),
  archiveListTitle: document.querySelector("#archiveListTitle"),
  archiveTable: document.querySelector("#archiveTable"),
  archiveEmpty: document.querySelector("#archiveEmpty"),
  archiveEmptyMessage: document.querySelector("#archiveEmptyMessage"),
  clearArchiveDates: document.querySelector("#clearArchiveDates"),
  invoiceDialog: document.querySelector("#invoiceDialog"),
  invoicePreview: document.querySelector("#invoicePreview"),
  dialogPdfBtn: document.querySelector("#dialogPdfBtn"),
  dialogCloseBtn: document.querySelector("#dialogCloseBtn"),
  gibDialog: document.querySelector("#gibDialog"),
  gibDialogTitle: document.querySelector("#gibDialogTitle"),
  gibForm: document.querySelector("#gibForm"),
  gibFirmName: document.querySelector("#gibFirmName"),
  gibInvoiceCount: document.querySelector("#gibInvoiceCount"),
  gibEnvironment: document.querySelector("#gibEnvironment"),
  gibFormStatus: document.querySelector("#gibFormStatus"),
  gibSubmitBtn: document.querySelector("#gibSubmitBtn"),
  gibSubmitLabel: document.querySelector("#gibSubmitLabel"),
  gibCancelBtn: document.querySelector("#gibCancelBtn"),
  gibSecondaryCancelBtn: document.querySelector("#gibSecondaryCancelBtn"),
  gibCredentialGroups: document.querySelector("#gibCredentialGroups"),
};

function issuerDetailsFromDraft(invoice) {
  return draftIssuerDetails(invoice, firms);
}

function firmName(key) {
  return firms.find((firm) => firm.key === key)?.name || key || "";
}

function findInvoice(id) {
  const key = String(id);
  return invoices.find((item) => item.id === key) || (pinnedInvoice?.id === key ? pinnedInvoice : undefined);
}

function editInvoice(invoice) {
  const restriction = invoiceEditRestriction(invoice.status);
  if (restriction) {
    toast(restriction);
    return;
  }
  location.href = `manual.html?id=${encodeURIComponent(invoice.id)}`;
}

function renderFirmFilter() {
  const current = nodes.archiveFirmFilter.value;
  const options = firms.filter((firm) => firm.id)
    .map((firm) => `<option value="${escapeHtml(firm.key)}">${escapeHtml(firm.name)}</option>`)
    .join("");
  nodes.archiveFirmFilter.innerHTML = `<option value="">Tümü</option>${options}`;
  if ([...nodes.archiveFirmFilter.options].some((option) => option.value === current)) nodes.archiveFirmFilter.value = current;
}

function archiveFilters() {
  const params = new URLSearchParams();
  if (nodes.archiveStartDate.value) params.set("baslangic", nodes.archiveStartDate.value);
  if (nodes.archiveEndDate.value) params.set("bitis", nodes.archiveEndDate.value);
  if (nodes.archiveFirmFilter.value) params.set("firmaId", nodes.archiveFirmFilter.value);
  if (nodes.archiveStatusFilter.value) params.set("durum", nodes.archiveStatusFilter.value);
  if (nodes.archiveSearch.value.trim()) params.set("q", nodes.archiveSearch.value.trim());
  return params;
}

function validateArchiveDates() {
  const { archiveStartDate: start, archiveEndDate: end, archiveDateError: error } = nodes;
  const invalid = Boolean(start.value && end.value && start.value > end.value);
  for (const field of [start, end]) field.setAttribute("aria-invalid", String(invalid));
  if (invalid && error.hidden) {
    error.hidden = false;
    error.textContent = "Başlangıç tarihi bitiş tarihinden sonra olamaz.";
  } else if (!invalid) {
    error.hidden = true;
    error.textContent = "";
  }
  return !invalid;
}

async function loadArchiveInvoices(params) {
  const payload = await api(`/api/faturalar?${params.toString()}`);
  return payload.invoices || [];
}

// Geçerli filtrelerle sunucudan kayıtları alır ve arşiv görünümünü yeniler.
async function refreshArchiveFromServer() {
  const requestId = ++archiveRequestId;
  if (!validateArchiveDates()) return;
  const params = archiveFilters();
  try {
    const loaded = await loadArchiveInvoices(params);
    if (requestId !== archiveRequestId) return;
    if (appliedArchiveFilters.toString() !== params.toString()) selectedInvoiceIds.clear();
    appliedArchiveFilters = params;
    invoices = loaded;
    renderArchive();
  } catch (error) {
    if (requestId === archiveRequestId) throw error;
  }
}

async function loadGibStatus() {
  try {
    const response = await fetch("/api/gib/status", { headers: { Accept: "application/json" } });
    if (!response.ok) return;
    const status = await response.json();
    gibPortalEnvironment = status.environment || "TEST";
    gibProductionEnabled = Boolean(status.productionEnabled);
    nodes.gibEnvironment.textContent = gibPortalEnvironment;
  } catch {
    gibPortalEnvironment = "TEST";
  }
}

function renderArchiveEmptyState() {
  const empty = invoices.length === 0;
  const start = formatDate(appliedArchiveFilters.get("baslangic"));
  const end = formatDate(appliedArchiveFilters.get("bitis"));
  const dateFiltered = Boolean(start || end);
  const clearHadFocus = document.activeElement === nodes.clearArchiveDates;
  nodes.archiveTable.hidden = empty;
  nodes.archiveEmpty.hidden = !empty;
  nodes.clearArchiveDates.hidden = !dateFiltered || !empty;

  if (empty) {
    let range = "";
    if (start && end) range = start === end ? `${start} tarihinde` : `${start} – ${end} aralığında`;
    else if (start) range = `${start} ve sonrasında`;
    else if (end) range = `${end} ve öncesinde`;

    nodes.archiveEmptyMessage.textContent = dateFiltered
      ? `${range} filtrelere uyan fatura bulunamadı.`
      : appliedArchiveFilters.size ? "Seçili filtrelere uyan fatura bulunamadı." : "Henüz fatura kaydı yok.";
  }
  if (clearHadFocus && nodes.clearArchiveDates.hidden) nodes.archiveListTitle.focus({ preventScroll: true });
}

function currentSelection() {
  return archiveSelection(invoices, selectedInvoiceIds, appliedArchiveFilters, archiveFilters());
}

function syncSelection() {
  const { pending, selected } = currentSelection();
  selectedInvoiceIds = new Set(selected.map(({ id }) => id));
  const selectedVisibleCount = selected.length;
  nodes.selectAllInvoices.disabled = pending || !invoices.length;
  nodes.exportCsvBtn.disabled = pending;
  nodes.archiveSummary.textContent = `${invoices.length} kayıt${selectedVisibleCount ? ` · ${selectedVisibleCount} seçili` : ""}`;
  nodes.selectAllInvoices.checked = invoices.length > 0 && selectedVisibleCount === invoices.length;
  nodes.selectAllInvoices.indeterminate = selectedVisibleCount > 0 && selectedVisibleCount < invoices.length;
  updateSubmissionButton(selected);
  return pending;
}

// Fatura listesini durumları ve seçili kayıt bilgileriyle tabloya yerleştirir.
function renderArchive() {
  const pending = syncSelection();
  renderArchiveEmptyState();
  if (!invoices.length) {
    nodes.invoiceTableBody.innerHTML = "";
    return;
  }

  nodes.invoiceTableBody.innerHTML = invoices
    .map((invoice) => {
      const chipClass = invoice.status === "Hazır" || invoice.status === "Resmi Kesildi" ? "chip--ok" : invoice.status === "GİB Taslağı" || invoice.status === "GİB Test Taslağı" ? "chip--info" : invoice.status === "Kontrol" || invoice.status === "GİB Kontrol" ? "chip--warn" : "chip--danger";
      const canCreateGibDraft = invoice.status === "Hazır";
      const editReason = invoiceEditRestriction(invoice.status);
      const locked = protectedPortalInvoice(invoice) ? 'disabled title="Canlı Portal kaydı"' : '';
      const marked = requestedInvoiceId && invoice.id === requestedInvoiceId ? ` class="is-target"` : "";
      return `<tr data-id="${invoice.id}"${marked}>
        <td class="archive__selection" data-label="Seçim">
          <span class="archive__field-label">Seçim</span>
          <label class="archive__check-label">
            <input class="archive__check" type="checkbox" aria-label="Faturayı seç" ${pending ? "disabled" : ""} ${selectedInvoiceIds.has(invoice.id) ? "checked" : ""} />
          </label>
        </td>
        <td class="archive__date" data-label="Tarih"><span class="archive__field-label">Tarih</span><span class="archive__field-value">${formatDate(invoice.issueDate)}</span></td>
        <td class="archive__number" data-label="Fatura no"><span class="archive__field-label">Fatura no</span><span class="archive__field-value">${escapeHtml(invoice.officialNo || invoice.localNo)}</span></td>
        <td class="archive__status" data-label="Durum"><span class="archive__field-label">Durum</span><span class="archive__field-value"><span class="chip ${chipClass}">${escapeHtml(invoice.status)}</span></span></td>
        <td class="archive__firm" data-label="Firma"><span class="archive__field-label">Firma</span><span class="archive__field-value">${escapeHtml(firmName(invoice.issuerKey))}</span></td>
        <td class="archive__customer" data-label="Alıcı"><span class="archive__field-label">Alıcı</span><span class="archive__field-value">${escapeHtml(customerDisplayName(invoice))}</span></td>
        <td class="archive__address">${escapeHtml([invoice.district, invoice.city].filter(Boolean).join("/"))}</td>
        <td class="archive__total u-num" data-label="Toplam"><span class="archive__field-label">Toplam</span><span class="archive__field-value">${formatCurrency(invoice.total, invoice.portalDetails?.currency)}</span></td>
        <td class="archive__actions" data-label="İşlemler">
          <span class="archive__field-label">İşlemler</span>
          <div class="table__actions">
            <button type="button" data-action="view" title="Görüntüle" aria-label="Faturayı görüntüle"><i data-lucide="eye"></i><span class="archive__action-label">Görüntüle</span></button>
            <button type="button" data-action="edit" aria-label="Faturayı düzenle" title="${editReason || 'Düzenle'}" ${editReason ? `disabled aria-describedby="edit-reason-${invoice.id}"` : ""}><i data-lucide="pencil"></i><span class="archive__action-label">Düzenle</span></button>
            <button type="button" data-action="pdf" title="PDF indir" aria-label="Faturayı PDF olarak indir"><i data-lucide="file-down"></i><span class="archive__action-label">PDF indir</span></button>
            <button type="button" data-action="send" title="GİB Portalında taslak oluştur" aria-label="GİB Portalında taslak oluştur" ${canCreateGibDraft ? "" : "disabled"}><i data-lucide="send"></i><span class="archive__action-label">GİB taslağı</span></button>
            <button type="button" data-action="delete" aria-label="Faturayı sil" ${locked || 'title="Sil"'}><i data-lucide="trash-2"></i><span class="archive__action-label">Sil</span></button>
          </div>
          ${editReason ? `<small class="archive__edit-reason" id="edit-reason-${invoice.id}">${editReason}</small>` : ""}
        </td>
      </tr>`;
    })
    .join("");

  if (window.lucide) lucide.createIcons();
}

function updateSubmissionButton(selected) {
  const count = selected.length;
  nodes.queueSelectedBtn.disabled = count === 0;
  nodes.deleteSelectedBtn.disabled = count === 0;
  nodes.verifyIssuedBtn.disabled = !gibProductionEnabled
    || !selected.some(isLivePortalDraft);
  nodes.verifyIssuedBtn.title = gibProductionEnabled ? "Seçili canlı GİB taslaklarının resmi onayını kontrol eder."
    : "Canlı Portal doğrulaması kapalı.";
  nodes.queueSelectedLabel.textContent = count ? `${count} GİB Taslağı Oluştur` : "GİB Taslağı Oluştur";
  nodes.deleteSelectedLabel.textContent = count ? `${count} Kaydı Sil` : "Seçilenleri Sil";
}

function handleSelectAllInvoices(event) {
  invoices.forEach((invoice) => {
    if (event.target.checked) selectedInvoiceIds.add(invoice.id);
    else selectedInvoiceIds.delete(invoice.id);
  });
  renderArchive();
}

function handleInvoiceSelection(event) {
  const checkbox = event.target.closest(".archive__check");
  if (!checkbox) return;
  const id = checkbox.closest("tr").dataset.id;
  if (checkbox.checked) selectedInvoiceIds.add(id);
  else selectedInvoiceIds.delete(id);
  renderArchive();
}

function isLivePortalDraft(invoice) {
  return invoice?.gibEnvironment === "PROD" && invoice?.status === "GİB Taslağı" && Boolean(invoice.gibUuid);
}

function protectedPortalInvoice(invoice) {
  return invoice?.status === "Resmi Kesildi" || (invoice?.gibEnvironment === "PROD" && ["GİB Taslağı", "GİB Kontrol"].includes(invoice.status));
}

// Seçilen kayıtlar için firmalara göre Portal giriş ve aktarım penceresini hazırlar.
function openGibDialog(ids, operation = "draft") {
  const verifying = operation === "verify";
  if (verifying && !gibProductionEnabled) return;
  const invoices = ids.map((id) => findInvoice(id)).filter(verifying ? isLivePortalDraft : Boolean);
  if (!invoices.length) {
    toast(verifying ? "Kontrol edilecek canlı GİB taslağını seçin." : "GİB taslağı oluşturulacak fatura seçin.");
    return;
  }
  if (!verifying && invoices.some((invoice) => invoice.status !== "Hazır")) {
    toast("Yalnızca Hazır durumundaki faturalar GİB taslağına aktarılabilir.");
    return;
  }
  const groups = groupGibInvoices(invoices);
  if (groups.some((group) => !group.firm)) {
    toast("Faturayı kesen firma bulunamadı.");
    return;
  }

  const environment = verifying ? "PROD" : gibPortalEnvironment;
  const isTest = environment === "TEST";

  gibOperation = operation;
  pendingGibInvoiceIds = invoices.map((invoice) => invoice.id);
  nodes.gibDialogTitle.textContent = verifying ? "Portal Onayını Kontrol Et" : "GİB Portal Bağlantısı";
  nodes.gibSubmitLabel.textContent = verifying ? "Onayı Kontrol Et" : "Taslakları Oluştur";
  nodes.gibFirmName.textContent = groups.length === 1 ? groups[0].firm.name : `${groups.length} firma`;
  nodes.gibInvoiceCount.textContent = String(invoices.length);
  nodes.gibEnvironment.textContent = environment;
  nodes.gibCredentialGroups.innerHTML = groups.map(({ firm, invoices: firmInvoices }) => `
    <section class="gib__group" data-firm-key="${escapeHtml(firm.key)}">
      <div class="gib__group-head">
        <strong>${escapeHtml(firm.name)}</strong>
        <span>${firmInvoices.length} fatura</span>
      </div>
      <div class="gib__fields">
        <label>
          <span>${isTest ? "GİB Test Kullanıcı Kodu" : "GİB Kullanıcı Kodu"}</span>
          <input class="gib__user" maxlength="100" required />
        </label>
        <label>
          <span>GİB Parolası</span>
          <input class="gib__password" type="password" required />
        </label>
      </div>
    </section>`).join("");
  nodes.gibFormStatus.textContent = verifying
    ? "Onay kontrolü, faturanın resmi durumunu ve belge numarasını günceller."
    : isTest
      ? "GİB test hesabınızın kullanıcı kodunu ve parolasını girin. Test taslakları ücretsizdir."
      : "Her firmanın GİB kullanıcı kodunu ve parolasını girin. Canlı Portal’da doğrulanan her taslak 1 kontör kullanır.";
  nodes.gibDialog.showModal();
  $(".gib__user", nodes.gibCredentialGroups)?.focus();
}

function closeGibDialog() {
  pendingGibInvoiceIds = [];
  nodes.gibDialog.close();
}

// Faturaları kesen firma kimliğine göre gruplandırır.
function groupGibInvoices(invoices) {
  const grouped = new Map();
  invoices.forEach((invoice) => {
    if (!grouped.has(invoice.issuerKey)) grouped.set(invoice.issuerKey, []);
    grouped.get(invoice.issuerKey).push(invoice);
  });
  return [...grouped.entries()].map(([firmKey, firmInvoices]) => ({
    firm: firms.find((firm) => firm.key === firmKey),
    invoices: firmInvoices,
  }));
}

function pendingGibGroups() {
  const invoices = pendingGibInvoiceIds
    .map((id) => findInvoice(id))
    .filter(Boolean);
  return groupGibInvoices(invoices);
}

function gibCredentialRow(firmKey) {
  return $$(".gib__group", nodes.gibCredentialGroups)
    .find((row) => row.dataset.firmKey === firmKey);
}

function gibErrorSummary(results) {
  const counts = new Map();
  for (const item of results) {
    if (item.error) counts.set(item.error, (counts.get(item.error) || 0) + 1);
  }
  return [...counts].map(([message, count]) => count === 1 ? message : `${count} fatura: ${message}`).join(" · ");
}

// Her firma grubunun giriş bilgilerini kullanarak seçili Portal işlemini gönderir.
async function submitGibOperation(event) {
  event.preventDefault();
  if (!pendingGibInvoiceIds.length || nodes.gibSubmitBtn.disabled) return;
  const verifying = gibOperation === "verify";
  const groups = pendingGibGroups();
  nodes.gibSubmitBtn.disabled = true;
  nodes.gibSubmitLabel.textContent = "Bağlanıyor...";
  nodes.gibFormStatus.textContent = verifying ? "Portal onayları kontrol ediliyor…" : `${pendingGibInvoiceIds.length} fatura GİB Portalına hazırlanıyor.`;

  try {
    const allResults = [];
    let testMismatchCount = 0;
    for (let index = 0; index < groups.length; index += 1) {
      const { firm, invoices } = groups[index];
      const row = gibCredentialRow(firm.key);
      const userCode = $(".gib__user", row)?.value.trim() || "";
      const password = $(".gib__password", row)?.value || "";
      nodes.gibFormStatus.textContent = `${firm.name} için ${invoices.length} fatura ${verifying ? "kontrol ediliyor" : "gönderiliyor"} (${index + 1}/${groups.length}).`;

      try {
        const response = await fetch(verifying ? "/api/gib/issuance-check" : "/api/gib/drafts", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json", 'X-HF-Request': '1' },
          body: JSON.stringify({
            firmKey: firm.key,
            userCode,
            password,
            invoiceIds: invoices.map((invoice) => invoice.id),
          }),
        });
        const result = await response.json().catch(() => ({}));
        if (result.accountMismatch && result.environment === "TEST") testMismatchCount += 1;
        if (Array.isArray(result.results) && (response.ok || result.results.length)) {
          allResults.push(...result.results);
        } else {
          const message = result.error || (verifying ? `${firm.name} Portal onayı doğrulanamadı.` : `${firm.name} taslakları oluşturulamadı.`);
          allResults.push(...invoices.map((invoice) => ({ id: invoice.id, ok: false, error: message })));
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : `${firm.name} GİB bağlantısı tamamlanamadı.`;
        allResults.push(...invoices.map((invoice) => ({ id: invoice.id, ok: false, error: message })));
      }
    }

    const succeeded = allResults.filter((item) => item.ok);
    const failed = allResults.filter((item) => !item.ok);
    const requiresReview = failed.filter((item) => item.requiresReview);
    const errors = gibErrorSummary(failed);
    [...succeeded, ...requiresReview].forEach((item) => selectedInvoiceIds.delete(item.id));
    await refreshArchiveFromServer();
    if (verifying) {
      if (succeeded.length) {
        closeGibDialog();
        toast(`${succeeded.length} resmi onay doğrulandı.${failed.length ? ` ${failed.length} kayıt doğrulanamadı. ${errors}` : ""}`);
      } else {
        nodes.gibFormStatus.textContent = errors || "Portal onayı doğrulanamadı.";
      }
      return;
    }
    if (succeeded.length || requiresReview.length) {
      closeGibDialog();
      const mismatchNote = testMismatchCount ? " Test hesabı VKN'si farklı olduğu için eşleşme yalnızca canlı ortamda zorunlu tutulacak." : "";
      const reviewNote = requiresReview.length ? ` ${requiresReview.length} kayıt Portal kontrolüne alındı ve tekrar gönderime kapatıldı.` : "";
      const hardFailures = failed.length - requiresReview.length;
      const charged = succeeded.filter((item) => item.charged).length;
      const creditNote = charged ? ` ${charged} kontör düşüldü.` : "";
      toast(`${succeeded.length} GİB ${gibPortalEnvironment === "TEST" ? "test " : ""}taslağı doğrulandı.${creditNote}${reviewNote}${hardFailures ? ` ${hardFailures} kayıt başarısız. ${gibErrorSummary(failed.filter((item) => !item.requiresReview))}` : ""}${mismatchNote}`);
    } else {
      nodes.gibFormStatus.textContent = errors || "Taslak oluşturulamadı.";
    }
  } catch (error) {
    nodes.gibFormStatus.textContent = error instanceof Error ? error.message : "GİB bağlantısı tamamlanamadı.";
  } finally {
    $$(".gib__password", nodes.gibCredentialGroups).forEach((input) => { input.value = ""; });
    nodes.gibSubmitBtn.disabled = false;
    nodes.gibSubmitLabel.textContent = verifying ? "Onayı Kontrol Et" : "Taslakları Oluştur";
  }
}

function handleInvoiceAction(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const row = button.closest("tr");
  const invoice = findInvoice(row.dataset.id);
  if (!invoice) return;

  if (button.dataset.action === "view") openInvoice(invoice);
  if (button.dataset.action === "edit") editInvoice(invoice);
  if (button.dataset.action === "pdf") downloadInvoicePdf(invoice);
  if (button.dataset.action === "send") openGibDialog([invoice.id]);
  if (button.dataset.action === "delete") deleteInvoice(invoice.id);
}

function openInvoice(invoice) {
  activeInvoiceId = invoice.id;
  pinnedInvoice = invoice;
  nodes.invoicePreview.innerHTML = invoiceHtml(invoice);
  nodes.invoiceDialog.showModal();
}

async function revealRequestedInvoice() {
  if (!requestedInvoiceId) return;
  try {
    let invoice = findInvoice(requestedInvoiceId);
    if (!invoice) {
      const payload = await api(`/api/faturalar?q=${encodeURIComponent(requestedInvoiceId)}`);
      invoice = (payload.invoices || []).find((item) => item.id === requestedInvoiceId) || null;
    }
    const row = [...nodes.invoiceTableBody.rows].find((item) => item.dataset.id === requestedInvoiceId);
    if (row) row.scrollIntoView({ block: "center" });
    if (invoice) openInvoice(invoice);
  } catch (error) {
    toast(error instanceof Error ? error.message : "Fatura açılamadı.");
  }
}

async function deleteInvoice(id) {
  const invoice = findInvoice(id);
  if (protectedPortalInvoice(invoice)) {
    toast("Canlı Portal kayıtları uygulamadan silinemez.");
    return;
  }
  if (!window.confirm("Bu fatura taslağı silinsin mi?")) return;
  try {
    await api(`/api/faturalar/${id}`, { method: "DELETE" });
  } catch (error) {
    toast(error instanceof Error ? error.message : "Fatura silinemedi.");
    return;
  }
  invoices = invoices.filter((item) => item.id !== id);
  selectedInvoiceIds.delete(id);
  await refreshArchiveFromServer();
  void fillStatusStrip();
  toast("Fatura kaydı silindi.");
}

// Seçili faturaların silme işlemlerini yürütür ve sonuç listesini günceller.
async function deleteSelectedInvoices() {
  const { selected } = currentSelection();
  if (!selected.length) {
    toast("Silinecek fatura kaydı seçin.");
    return;
  }

  const deletable = selected.filter((invoice) => !protectedPortalInvoice(invoice));
  if (!deletable.length) {
    toast("Canlı Portal kayıtları uygulamadan silinemez.");
    return;
  }

  const blockedCount = selected.length - deletable.length;
  const blockedNote = blockedCount ? ` ${blockedCount} canlı Portal kaydı korunacak.` : "";
  if (!window.confirm(`${deletable.length} fatura kaydı silinsin mi?${blockedNote}`)) return;

  let deleted = 0;
  for (const invoice of deletable) {
    try {
      await api(`/api/faturalar/${invoice.id}`, { method: "DELETE" });
      invoices = invoices.filter((item) => item.id !== invoice.id);
      selectedInvoiceIds.delete(invoice.id);
      deleted += 1;
    } catch (error) {
      toast(error instanceof Error ? error.message : "Fatura silinemedi.");
      break;
    }
  }
  await refreshArchiveFromServer();
  void fillStatusStrip();
  if (deleted) toast(`${deleted} fatura kaydı silindi.${blockedNote}`);
}

// Fatura bilgilerini görüntüleme ve PDF çıktısı için HTML şablonuna dönüştürür.
function invoiceHtml(invoice) {
  const issuer = issuerDetailsFromDraft(invoice);
  const rules = fieldRulesOf(firms.find((firm) => firm.key === invoice.issuerKey));
  const details = invoice.portalDetails;
  const currency = details?.currency || 'TRY';
  const money = (value) => formatCurrency(value, currency);
  const addressRow = rules.adres.shown
    ? `<div class="kv"><span>Adres</span><span>${escapeHtml([details?.addressLine, [invoice.district, invoice.city].filter(Boolean).join('/')].filter(Boolean).join(' · '))}</span></div>`
    : "";
  const channelRow = rules.satis_kanali.shown
    ? `<div class="kv"><span>Satış kanalı</span><span>${escapeHtml(invoice.salesChannel || "-")}</span></div>`
    : "";
  const note = invoiceNote(blankClosedFields(invoice, rules));
  const noteBox = note
    ? `<section class="invoice__box"><h4>Fatura Notu</h4><div class="invoice__note">${escapeHtml(note)}</div></section>`
    : "";
  return `<article class="invoice" id="printableInvoice">
    <div class="invoice__title">
      <div>
        <h3>e-Arşiv Fatura Taslağı</h3>
        <div class="u-muted">${escapeHtml(invoice.gibStatus || "Entegratör bekliyor")}</div>
      </div>
      <div>
        <div class="kv"><span>No</span><strong>${escapeHtml(invoice.officialNo || invoice.localNo)}</strong></div>
        <div class="kv"><span>UUID</span><span>${escapeHtml(invoice.uuid)}</span></div>
      </div>
    </div>

    <div class="invoice__grid">
      <section class="invoice__box">
        <h4>Satıcı</h4>
        <div class="kv"><span>Firma</span><strong>${escapeHtml(issuer.issuerName || invoice.issuerKey)}</strong></div>
        <div class="kv"><span>VKN</span><span>${escapeHtml(issuer.issuerVkn || "-")}</span></div>
        <div class="kv"><span>Vergi Dairesi</span><span>${escapeHtml(issuer.issuerTaxOffice || "-")}</span></div>
        <div class="kv"><span>Adres</span><span>${escapeHtml(issuer.issuerAddress || "-")}</span></div>
      </section>
      <section class="invoice__box">
        <h4>Alıcı</h4>
        <div class="kv"><span>VKN/TCKN</span><strong>${escapeHtml(invoice.taxId || DEFAULT_TAX_ID)}</strong></div>
        <div class="kv"><span>Ad/Ünvan</span><span>${escapeHtml(customerDisplayName(invoice))}</span></div>
        <div class="kv"><span>Vergi Dairesi</span><span>${escapeHtml(invoice.taxOffice || "-")}</span></div>
        <div class="kv"><span>Ülke</span><span>${escapeHtml(details?.country || 'Türkiye')}</span></div>
        ${addressRow}
      </section>
      <section class="invoice__box">
        <h4>Fatura</h4>
        <div class="kv"><span>Tarih</span><span>${formatDate(invoice.issueDate)}</span></div>
        <div class="kv"><span>Saat</span><span>${escapeHtml(invoice.issueTime || "")}</span></div>
        <div class="kv"><span>Tip</span><span>${escapeHtml(invoice.invoiceType || "SATIŞ")}</span></div>
        <div class="kv"><span>Para Birimi</span><span>${escapeHtml(CURRENCIES[currency] || currency)}</span></div>
        ${details?.currencyRate ? `<div class="kv"><span>Döviz Kuru</span><span>${escapeHtml(details.currencyRate)}</span></div>` : ''}
        ${details?.dispatchNumber ? `<div class="kv"><span>İrsaliye</span><span>${escapeHtml(details.dispatchNumber)} · ${formatDate(details.dispatchDate)}</span></div>` : ''}
        ${channelRow}
      </section>
      ${noteBox}
    </div>

    <table class="invoice__lines">
      <thead>
        <tr>
          <th>Mal/Hizmet</th>
          <th class="u-num">Miktar</th>
          <th>Birim</th>
          <th class="u-num">Birim Fiyat</th>
          <th class="u-num">İskonto</th>
          <th class="u-num">KDV</th>
          <th class="u-num">Toplam</th>
        </tr>
      </thead>
      <tbody>
        ${invoiceLines(invoice).map((line) => `<tr>
          <td>${escapeHtml(line.name || '—')}</td>
          <td class="u-num">${escapeHtml(line.quantity)}</td>
          <td>${escapeHtml(UNITS[line.unit] || 'Adet')}</td>
          <td class="u-num">${money(line.unitPrice)}</td>
          <td class="u-num">${money(line.discountAmount)}</td>
          <td class="u-num">${money(line.vat)}</td>
          <td class="u-num">${money(line.gross)}</td>
        </tr>`).join('')}
      </tbody>
    </table>
    ${details ? `<div class="kv"><span>Ödenecek Tutar</span><strong>${money(invoice.total)}</strong></div>` : ''}
  </article>`;
}

let pdfLibraryPromise;

function loadPdfLibrary() {
  if (window.html2pdf) return Promise.resolve(window.html2pdf);
  pdfLibraryPromise ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/vendor/html2pdf.js";
    script.onload = () => window.html2pdf ? resolve(window.html2pdf) : reject(new Error("PDF kütüphanesi kullanılamıyor."));
    script.onerror = () => {
      script.remove();
      reject(new Error("PDF kütüphanesi yüklenemedi."));
    };
    document.head.append(script);
  }).catch((error) => {
    pdfLibraryPromise = null;
    throw error;
  });
  return pdfLibraryPromise;
}

async function downloadInvoicePdf(invoice) {
  const html = invoiceHtml(invoice);
  const wrapper = document.createElement("div");
  wrapper.style.position = "fixed";
  wrapper.style.left = "-9999px";
  wrapper.style.top = "0";
  wrapper.style.width = "900px";
  wrapper.innerHTML = html;
  document.body.appendChild(wrapper);

  const filename = `${invoice.officialNo || invoice.localNo}-${slug(customerDisplayName(invoice))}.pdf`;
  try {
    const makePdf = await loadPdfLibrary();
    await makePdf()
      .set({
        margin: 8,
        filename,
        image: { type: "jpeg", quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
      })
      .from(wrapper.firstElementChild)
      .save();
  } catch {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast("PDF hazırlanamadı. Tarayıcıda açılır pencerelere izin verip tekrar deneyin.");
      return;
    }
    printWindow.document.write(`<!doctype html><html><head><title>${filename}</title><link rel="stylesheet" href="css/base.css"><link rel="stylesheet" href="css/invoice.css"></head><body>${html}<script>window.onload=()=>window.print();<\/script></body></html>`);
    printWindow.document.close();
  } finally {
    wrapper.remove();
  }
}

function exportArchiveCsv() {
  if (!invoices.length) {
    toast("Dışa aktarılacak kayıt yok.");
    return;
  }

  const headers = ["Tarih", "No", "Durum", "Firma", "Alici", "TCKN/VKN", "Adres", "Plaka", "Telefon", "Matrah", "KDV", "Toplam", "Para Birimi"];
  const csvRows = invoices.map((invoice) => [
    invoice.issueDate,
    invoice.officialNo || invoice.localNo,
    invoice.status,
    firmName(invoice.issuerKey),
    customerDisplayName(invoice),
    invoice.taxId,
    [invoice.district, invoice.city].filter(Boolean).join("/"),
    invoice.plate,
    invoice.phone,
    formatMoney(invoice.net),
    formatMoney(invoice.vat),
    formatMoney(invoice.total),
    invoice.portalDetails?.currency || 'TRY',
  ]);
  const csv = [headers, ...csvRows].map((row) => row.map(csvEscape).join(";")).join("\n");
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  const startDate = nodes.archiveStartDate.value || "baslangic";
  const endDate = nodes.archiveEndDate.value || "bitis";
  link.download = `faturalar-${startDate}-${endDate}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

function bindArchive() {
  let archiveTimer = 0;
  const reload = () => refreshArchiveFromServer().catch((error) => toast(error instanceof Error ? error.message : "Arşiv yüklenemedi."));
  const syncFilterChange = () => {
    const pending = syncSelection();
    for (const checkbox of nodes.invoiceTableBody.querySelectorAll(".archive__check")) {
      checkbox.disabled = pending;
      if (pending) checkbox.checked = false;
    }
  };
  const queue = () => {
    clearTimeout(archiveTimer);
    archiveRequestId += 1;
    syncFilterChange();
    if (validateArchiveDates()) archiveTimer = setTimeout(reload, 250);
  };
  [nodes.archiveStartDate, nodes.archiveEndDate, nodes.archiveFirmFilter, nodes.archiveStatusFilter, nodes.archiveSearch].forEach((node) => {
    node.addEventListener("input", queue);
    node.addEventListener("change", queue);
  });
  nodes.clearArchiveDates.addEventListener("click", () => {
    clearTimeout(archiveTimer);
    nodes.archiveStartDate.value = "";
    nodes.archiveEndDate.value = "";
    syncFilterChange();
    void reload();
  });
  nodes.exportCsvBtn.addEventListener("click", exportArchiveCsv);
  nodes.deleteSelectedBtn.addEventListener("click", () => { void deleteSelectedInvoices(); });
  const selectedIds = () => currentSelection().selected.map(({ id }) => id);
  nodes.queueSelectedBtn.addEventListener("click", () => openGibDialog(selectedIds()));
  nodes.verifyIssuedBtn.addEventListener("click", () => openGibDialog(selectedIds(), "verify"));
  nodes.selectAllInvoices.addEventListener("change", handleSelectAllInvoices);
  nodes.invoiceTableBody.addEventListener("click", handleInvoiceAction);
  nodes.invoiceTableBody.addEventListener("change", handleInvoiceSelection);
  nodes.dialogCloseBtn.addEventListener("click", () => nodes.invoiceDialog.close());
  nodes.dialogPdfBtn.addEventListener("click", () => {
    const invoice = findInvoice(activeInvoiceId);
    if (invoice) void downloadInvoicePdf(invoice);
  });
  nodes.gibForm.addEventListener("submit", (event) => { void submitGibOperation(event); });
  [nodes.gibCancelBtn, nodes.gibSecondaryCancelBtn].forEach((button) => button.addEventListener("click", closeGibDialog));
  nodes.gibDialog.addEventListener("close", () => {
    $$(".gib__password", nodes.gibCredentialGroups).forEach((input) => { input.value = ""; });
    nodes.gibFormStatus.textContent = "";
  });
}

const sessionUser = await requireSession();
if (sessionUser) {
  const pageParams = new URLSearchParams(location.search);
  requestedInvoiceId = pageParams.get("id")?.trim() || "";
  const saved = pageParams.get('saved');
  const savedDate = /^\d{4}-\d{2}-\d{2}$/.test(pageParams.get('date') || '') ? pageParams.get('date') : '';
  const requestedStatus = pageParams.get("durum");
  if ([...nodes.archiveStatusFilter.options].some(({ value }) => value === requestedStatus)) {
    nodes.archiveStatusFilter.value = requestedStatus;
  }
  const initialDate = savedDate || (nodes.archiveStatusFilter.value ? "" : localDateValue());
  nodes.archiveStartDate.value = initialDate;
  nodes.archiveEndDate.value = initialDate;
  if (['created', 'updated'].includes(saved)) {
    const message = saved === 'updated' ? 'Fatura taslağı güncellendi.' : 'Fatura taslağı kaydedildi.';
    const review = pageParams.get('review') === '1';
    showNotice(document.querySelector('#archiveNotice'), review ? `${message} Kontrol bekleyen alanları düzenleyebilirsiniz.` : message, review ? 'warning' : 'success');
    for (const key of ['saved', 'review', 'date']) pageParams.delete(key);
    history.replaceState(null, '', `${location.pathname}${pageParams.size ? `?${pageParams}` : ''}${location.hash}`);
  }
  try {
    const params = archiveFilters();
    const [loadedFirms, loadedInvoices] = await Promise.all([loadFirms(), loadArchiveInvoices(params), loadGibStatus()]);
    appliedArchiveFilters = params;
    firms = loadedFirms;
    invoices = loadedInvoices;
    renderFirmFilter();
    bindArchive();
    renderArchive();
    await revealRequestedInvoice();
  } catch (error) {
    toast(error instanceof Error ? error.message : "Faturalar yüklenemedi.");
  }
  paintIcons();
}

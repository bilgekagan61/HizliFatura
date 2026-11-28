import { fieldRulesOf } from "./fields.js";
import {
  DEFAULT_TAX_ID,
  SERVICE_NAME,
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
let gibTestSessionIds = new Map();

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const nodes = {
  archiveStartDate: document.querySelector("#archiveStartDate"),
  archiveEndDate: document.querySelector("#archiveEndDate"),
  archiveFirmFilter: document.querySelector("#archiveFirmFilter"),
  archiveSearch: document.querySelector("#archiveSearch"),
  exportCsvBtn: document.querySelector("#exportCsvBtn"),
  deleteSelectedBtn: document.querySelector("#deleteSelectedBtn"),
  deleteSelectedLabel: document.querySelector("#deleteSelectedLabel"),
  queueSelectedBtn: document.querySelector("#queueSelectedBtn"),
  queueSelectedLabel: document.querySelector("#queueSelectedLabel"),
  selectAllInvoices: document.querySelector("#selectAllInvoices"),
  invoiceTableBody: document.querySelector("#invoiceTableBody"),
  archiveSummary: document.querySelector("#archiveSummary"),
  invoiceDialog: document.querySelector("#invoiceDialog"),
  invoicePreview: document.querySelector("#invoicePreview"),
  dialogPdfBtn: document.querySelector("#dialogPdfBtn"),
  dialogCloseBtn: document.querySelector("#dialogCloseBtn"),
  gibDialog: document.querySelector("#gibDialog"),
  gibForm: document.querySelector("#gibForm"),
  gibFirmName: document.querySelector("#gibFirmName"),
  gibInvoiceCount: document.querySelector("#gibInvoiceCount"),
  gibEnvironment: document.querySelector("#gibEnvironment"),
  gibFormStatus: document.querySelector("#gibFormStatus"),
  gibSubmitBtn: document.querySelector("#gibSubmitBtn"),
  gibSubmitLabel: document.querySelector("#gibSubmitLabel"),
  gibCancelBtn: document.querySelector("#gibCancelBtn"),
  gibSecondaryCancelBtn: document.querySelector("#gibSecondaryCancelBtn"),
  gibTestUserBtn: document.querySelector("#gibTestUserBtn"),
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

function filteredInvoices() {
  return invoices;
}

function usesServer() {
  return true;
}

function saveState() {}

function renderStats() {
  void fillStatusStrip();
}

function editInvoice(invoice) {
  if (!["Hazır", "Kontrol"].includes(invoice.status)) {
    toast("Gönderim kuyruğundaki veya resmi kesilmiş faturalar düzenlenemez.");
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

async function refreshArchiveFromServer() {
  const params = new URLSearchParams();
  if (nodes.archiveStartDate.value) params.set("baslangic", nodes.archiveStartDate.value);
  if (nodes.archiveEndDate.value) params.set("bitis", nodes.archiveEndDate.value);
  if (nodes.archiveFirmFilter.value) params.set("firmaId", nodes.archiveFirmFilter.value);
  if (nodes.archiveSearch.value.trim()) params.set("q", nodes.archiveSearch.value.trim());
  const payload = await api(`/api/faturalar?${params.toString()}`);
  invoices = payload.invoices || [];
  renderArchive();
}

async function loadGibStatus() {
  try {
    const response = await fetch("/api/gib/status", { headers: { Accept: "application/json" } });
    if (!response.ok) return;
    const status = await response.json();
    gibPortalEnvironment = status.environment || "TEST";
    nodes.gibEnvironment.textContent = gibPortalEnvironment;
    nodes.gibTestUserBtn.hidden = gibPortalEnvironment !== "TEST";
  } catch {
    gibPortalEnvironment = "TEST";
    nodes.gibTestUserBtn.hidden = false;
  }
}

function renderArchive() {
  const invoices = filteredInvoices();
  const visibleIds = new Set(invoices.map((invoice) => invoice.id));
  const selectedVisibleCount = [...selectedInvoiceIds].filter((id) => visibleIds.has(id)).length;
  nodes.archiveSummary.textContent = `${invoices.length} kayıt${selectedVisibleCount ? ` · ${selectedVisibleCount} seçili` : ""}`;
  nodes.selectAllInvoices.checked = invoices.length > 0 && selectedVisibleCount === invoices.length;
  nodes.selectAllInvoices.indeterminate = selectedVisibleCount > 0 && selectedVisibleCount < invoices.length;
  updateSubmissionButton();
  if (!invoices.length) {
    nodes.invoiceTableBody.innerHTML = `<tr class="archive__empty-row"><td colspan="10" class="u-muted">Kayıt yok.</td></tr>`;
    return;
  }

  nodes.invoiceTableBody.innerHTML = invoices
    .map((invoice) => {
      const chipClass = invoice.status === "Hazır" || invoice.status === "Resmi Kesildi" ? "chip--ok" : invoice.status === "GİB Taslağı" || invoice.status === "GİB Test Taslağı" ? "chip--info" : invoice.status === "Kontrol" || invoice.status === "GİB Kontrol" ? "chip--warn" : "chip--danger";
      const canCreateGibDraft = invoice.status === "Hazır";
      const marked = requestedInvoiceId && invoice.id === requestedInvoiceId ? ` class="is-target"` : "";
      return `<tr data-id="${invoice.id}"${marked}>
        <td class="archive__selection" data-label="Seçim">
          <span class="archive__field-label">Seçim</span>
          <label class="archive__check-label">
            <input class="archive__check" type="checkbox" aria-label="Faturayı seç" ${selectedInvoiceIds.has(invoice.id) ? "checked" : ""} />
          </label>
        </td>
        <td class="archive__date" data-label="Tarih"><span class="archive__field-label">Tarih</span><span class="archive__field-value">${formatDate(invoice.issueDate)}</span></td>
        <td class="archive__number" data-label="Fatura no"><span class="archive__field-label">Fatura no</span><span class="archive__field-value">${escapeHtml(invoice.officialNo || invoice.localNo)}</span></td>
        <td class="archive__status" data-label="Durum"><span class="archive__field-label">Durum</span><span class="archive__field-value"><span class="chip ${chipClass}">${escapeHtml(invoice.status)}</span></span></td>
        <td class="archive__firm" data-label="Firma"><span class="archive__field-label">Firma</span><span class="archive__field-value">${escapeHtml(firmName(invoice.issuerKey))}</span></td>
        <td class="archive__customer" data-label="Alıcı"><span class="archive__field-label">Alıcı</span><span class="archive__field-value">${escapeHtml(customerDisplayName(invoice))}</span></td>
        <td>${escapeHtml(invoice.district)}/${escapeHtml(invoice.city)}</td>
        <td>${escapeHtml(invoice.plate || "")}</td>
        <td class="archive__total u-num" data-label="Toplam"><span class="archive__field-label">Toplam</span><span class="archive__field-value">${formatCurrency(invoice.total)}</span></td>
        <td class="archive__actions" data-label="İşlemler">
          <span class="archive__field-label">İşlemler</span>
          <div class="table__actions">
            <button type="button" data-action="view" title="Görüntüle" aria-label="Faturayı görüntüle"><i data-lucide="eye"></i><span class="archive__action-label">Görüntüle</span></button>
            <button type="button" data-action="edit" title="Düzenle" aria-label="Faturayı düzenle"><i data-lucide="pencil"></i><span class="archive__action-label">Düzenle</span></button>
            <button type="button" data-action="pdf" title="PDF indir" aria-label="Faturayı PDF olarak indir"><i data-lucide="file-down"></i><span class="archive__action-label">PDF indir</span></button>
            <button type="button" data-action="send" title="GİB Portalında taslak oluştur" aria-label="GİB Portalında taslak oluştur" ${canCreateGibDraft ? "" : "disabled"}><i data-lucide="send"></i><span class="archive__action-label">GİB taslağı</span></button>
            <button type="button" data-action="delete" title="Sil" aria-label="Faturayı sil"><i data-lucide="trash-2"></i><span class="archive__action-label">Sil</span></button>
          </div>
        </td>
      </tr>`;
    })
    .join("");

  if (window.lucide) lucide.createIcons();
}

function updateSubmissionButton() {
  const count = selectedInvoiceIds.size;
  nodes.queueSelectedBtn.disabled = count === 0;
  nodes.deleteSelectedBtn.disabled = count === 0;
  nodes.queueSelectedLabel.textContent = count ? `${count} GİB Taslağı Oluştur` : "GİB Taslağı Oluştur";
  nodes.deleteSelectedLabel.textContent = count ? `${count} Kaydı Sil` : "Seçilenleri Sil";
}

function handleSelectAllInvoices(event) {
  const invoices = filteredInvoices();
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

function openGibDialog(ids) {
  const invoices = ids.map((id) => findInvoice(id)).filter(Boolean);
  if (!invoices.length) {
    toast("GİB taslağı oluşturulacak fatura seçin.");
    return;
  }
  if (invoices.some((invoice) => invoice.status !== "Hazır")) {
    toast("Yalnızca Hazır durumundaki faturalar GİB taslağına aktarılabilir.");
    return;
  }
  const groups = groupGibInvoices(invoices);
  if (groups.some((group) => !group.firm)) {
    toast("Faturayı kesen firma bulunamadı.");
    return;
  }

  pendingGibInvoiceIds = invoices.map((invoice) => invoice.id);
  nodes.gibFirmName.textContent = groups.length === 1 ? groups[0].firm.name : `${groups.length} firma`;
  nodes.gibInvoiceCount.textContent = String(invoices.length);
  nodes.gibEnvironment.textContent = gibPortalEnvironment;
  nodes.gibCredentialGroups.innerHTML = groups.map(({ firm, invoices: firmInvoices }) => `
    <section class="gib__group" data-firm-key="${escapeHtml(firm.key)}">
      <div class="gib__group-head">
        <strong>${escapeHtml(firm.name)}</strong>
        <span>${firmInvoices.length} fatura</span>
      </div>
      <div class="gib__fields">
        <label>
          <span>GİB Kullanıcı Kodu</span>
          <input class="gib__user" autocomplete="username" required />
        </label>
        <label>
          <span>GİB Parolası</span>
          <input class="gib__password" type="password" autocomplete="current-password" required />
        </label>
      </div>
    </section>`).join("");
  nodes.gibFormStatus.textContent = gibPortalEnvironment === "TEST" ? "Test ortamında yalnızca deneme taslağı oluşturulur." : "Canlı ortam: taslaklar resmî Portal hesabında oluşur.";
  nodes.gibDialog.showModal();
  $(".gib__user", nodes.gibCredentialGroups)?.focus();
}

function closeGibDialog() {
  void releaseGibTestSessions();
  pendingGibInvoiceIds = [];
  nodes.gibDialog.close();
}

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

async function releaseGibTestSessions() {
  const sessionIds = [...gibTestSessionIds.values()];
  gibTestSessionIds = new Map();
  await Promise.all(sessionIds.map(async (sessionId) => {
    try {
      await fetch("/api/gib/test-user", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Accept: "application/json", 'X-HF-Request': '1' },
        body: JSON.stringify({ sessionId }),
      });
    } catch {
      // The short-lived server session will be pruned automatically.
    }
  }));
}

async function loadGibTestUser() {
  nodes.gibTestUserBtn.disabled = true;
  const groups = pendingGibGroups();
  nodes.gibFormStatus.textContent = `${groups.length} firma için GİB test kullanıcısı hazırlanıyor...`;
  try {
    await releaseGibTestSessions();
    for (const { firm } of groups) {
      const response = await fetch("/api/gib/test-user", {
        method: "POST",
        headers: { Accept: "application/json", 'X-HF-Request': '1' },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "GİB test kullanıcısı alınamadı.");
      gibTestSessionIds.set(firm.key, result.sessionId);
      const row = gibCredentialRow(firm.key);
      $(".gib__user", row).value = result.userCode;
      $(".gib__password", row).value = result.password;
    }
    nodes.gibFormStatus.textContent = "Geçici test kullanıcıları hazır. Yalnızca örnek verilerle devam edin.";
    toast(`${groups.length} firma için GİB test kullanıcısı hazırlandı.`);
  } catch (error) {
    nodes.gibFormStatus.textContent = error instanceof Error ? error.message : "GİB test kullanıcısı alınamadı.";
  } finally {
    nodes.gibTestUserBtn.disabled = false;
  }
}

async function submitGibDrafts(event) {
  event.preventDefault();
  if (!pendingGibInvoiceIds.length) return;
  const groups = pendingGibGroups();
  nodes.gibSubmitBtn.disabled = true;
  nodes.gibSubmitLabel.textContent = "Bağlanıyor...";
  nodes.gibFormStatus.textContent = `${pendingGibInvoiceIds.length} fatura GİB Portalına hazırlanıyor.`;

  try {
    const allResults = [];
    let testMismatchCount = 0;
    for (let index = 0; index < groups.length; index += 1) {
      const { firm, invoices } = groups[index];
      const row = gibCredentialRow(firm.key);
      const userCode = $(".gib__user", row)?.value.trim() || "";
      const password = $(".gib__password", row)?.value || "";
      nodes.gibFormStatus.textContent = `${firm.name}: ${invoices.length} fatura gönderiliyor (${index + 1}/${groups.length}).`;

      try {
        const response = await fetch("/api/gib/drafts", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json", 'X-HF-Request': '1' },
          body: JSON.stringify({
            firmKey: firm.key,
            userCode,
            password,
            testSessionId: gibTestSessionIds.get(firm.key) || "",
            invoiceIds: invoices.map((invoice) => invoice.id),
          }),
        });
        const result = await response.json().catch(() => ({}));
        if (result.accountMismatch && result.environment === "TEST") testMismatchCount += 1;
        if (response.ok) {
          allResults.push(...result.results);
        } else if (result.results?.length) {
          allResults.push(...result.results);
        } else {
          const message = result.error || `${firm.name} taslakları oluşturulamadı.`;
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
    [...succeeded, ...requiresReview].forEach((item) => selectedInvoiceIds.delete(item.id));
    await refreshArchiveFromServer();
    if (succeeded.length || requiresReview.length) {
      gibTestSessionIds = new Map();
      closeGibDialog();
      const mismatchNote = testMismatchCount ? " Test hesabı VKN'si farklı olduğu için eşleşme yalnızca canlı ortamda zorunlu tutulacak." : "";
      const reviewNote = requiresReview.length ? ` ${requiresReview.length} kayıt Portal kontrolüne alındı ve tekrar gönderime kapatıldı.` : "";
      const hardFailures = failed.length - requiresReview.length;
      toast(`${succeeded.length} GİB ${gibPortalEnvironment === "TEST" ? "test " : ""}taslağı doğrulandı.${reviewNote}${hardFailures ? ` ${hardFailures} kayıt başarısız.` : ""}${mismatchNote}`);
    } else {
      nodes.gibFormStatus.textContent = failed.map((item) => item.error).join(" · ") || "Taslak oluşturulamadı.";
    }
  } catch (error) {
    nodes.gibFormStatus.textContent = error instanceof Error ? error.message : "GİB bağlantısı tamamlanamadı.";
  } finally {
    await releaseGibTestSessions();
    $$(".gib__password", nodes.gibCredentialGroups).forEach((input) => { input.value = ""; });
    nodes.gibSubmitBtn.disabled = false;
    nodes.gibSubmitLabel.textContent = "Taslakları Oluştur";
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
  if (invoice?.status === "Resmi Kesildi") {
    toast("Resmi kesilmiş fatura silinemez; iptal süreci uygulanmalıdır.");
    return;
  }
  if (!window.confirm("Bu fatura taslağı silinsin mi?")) return;
  if (usesServer()) {
    try {
      await api(`/api/faturalar/${id}`, { method: "DELETE" });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Fatura silinemedi.");
      return;
    }
  }
  invoices = invoices.filter((item) => item.id !== id);
  selectedInvoiceIds.delete(id);
  if (usesServer()) await refreshArchiveFromServer();
  else {
    saveState();
    renderArchive();
  }
  renderStats();
  toast("Fatura kaydı silindi.");
}

async function deleteSelectedInvoices() {
  const selected = [...selectedInvoiceIds].map((id) => findInvoice(id)).filter(Boolean);
  if (!selected.length) {
    toast("Silinecek fatura kaydı seçin.");
    return;
  }

  const blocked = selected.filter((invoice) => invoice.status === "Resmi Kesildi");
  const deletable = selected.filter((invoice) => invoice.status !== "Resmi Kesildi");
  if (!deletable.length) {
    toast("Resmi kesilmiş faturalar toplu olarak silinemez.");
    return;
  }

  const blockedNote = blocked.length ? ` ${blocked.length} resmi fatura korunacak.` : "";
  if (!window.confirm(`${deletable.length} fatura kaydı silinsin mi?${blockedNote}`)) return;

  let deleted = 0;
  for (const invoice of deletable) {
    try {
      if (usesServer()) await api(`/api/faturalar/${invoice.id}`, { method: "DELETE" });
      invoices = invoices.filter((item) => item.id !== invoice.id);
      selectedInvoiceIds.delete(invoice.id);
      deleted += 1;
    } catch (error) {
      toast(error instanceof Error ? error.message : "Fatura silinemedi.");
      break;
    }
  }
  if (!usesServer()) saveState();
  if (usesServer()) await refreshArchiveFromServer();
  else renderArchive();
  renderStats();
  if (deleted) toast(`${deleted} fatura kaydı silindi.${blockedNote}`);
}

function invoiceHtml(invoice) {
  const issuer = issuerDetailsFromDraft(invoice);
  const rules = fieldRulesOf(firms.find((firm) => firm.key === invoice.issuerKey));
  const addressRow = rules.adres.shown
    ? `<div class="kv"><span>Adres</span><span>${escapeHtml(invoice.district)}/${escapeHtml(invoice.city)}</span></div>`
    : "";
  const channelRow = rules.satis_kanali.shown
    ? `<div class="kv"><span>Satış kanalı</span><span>${escapeHtml(invoice.salesChannel || "-")}</span></div>`
    : "";
  const serviceName = rules.hizmet.shown ? (invoice.serviceName || SERVICE_NAME) : "—";
  const note = invoiceNote(invoice);
  const noteBox = rules.plaka.shown || rules.telefon.shown
    ? `<section class="invoice__box"><h4>Not</h4><div class="invoice__note">${escapeHtml(note)}</div></section>`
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
        ${addressRow}
      </section>
      <section class="invoice__box">
        <h4>Fatura</h4>
        <div class="kv"><span>Tarih</span><span>${formatDate(invoice.issueDate)}</span></div>
        <div class="kv"><span>Saat</span><span>${escapeHtml(invoice.issueTime || "")}</span></div>
        <div class="kv"><span>Tip</span><span>${escapeHtml(invoice.invoiceType || "SATIŞ")}</span></div>
        <div class="kv"><span>Para Birimi</span><span>Türk Lirası</span></div>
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
          <th class="u-num">KDV</th>
          <th class="u-num">Toplam</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${escapeHtml(serviceName)}</td>
          <td class="u-num">${invoice.quantity || 1}</td>
          <td>${escapeHtml(invoice.unit || "Adet")}</td>
          <td class="u-num">${formatCurrency(invoice.net)}</td>
          <td class="u-num">${formatCurrency(invoice.vat)}</td>
          <td class="u-num">${formatCurrency(invoice.total)}</td>
        </tr>
      </tbody>
    </table>
  </article>`;
}

function invoiceNote(invoice) {
  const rules = fieldRulesOf(firms.find((firm) => firm.key === invoice.issuerKey));
  return [
    rules.plaka.shown ? invoice.plate : "",
    rules.telefon.shown ? invoice.phone : "",
  ].filter(Boolean).join("\n");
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
    if (!window.html2pdf) throw new Error("PDF library missing");
    await html2pdf()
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
    printWindow.document.write(`<!doctype html><html><head><title>${filename}</title><link rel="stylesheet" href="css/base.css"><link rel="stylesheet" href="css/invoice.css"></head><body>${html}<script>window.onload=()=>window.print();<\/script></body></html>`);
    printWindow.document.close();
  } finally {
    wrapper.remove();
  }
}

function exportArchiveCsv() {
  const rows = filteredInvoices();
  if (!rows.length) {
    toast("Dışa aktarılacak kayıt yok.");
    return;
  }

  const headers = ["Tarih", "No", "Durum", "Firma", "Alici", "TCKN/VKN", "Adres", "Plaka", "Telefon", "Matrah", "KDV", "Toplam"];
  const csvRows = rows.map((invoice) => [
    invoice.issueDate,
    invoice.officialNo || invoice.localNo,
    invoice.status,
    firmName(invoice.issuerKey),
    customerDisplayName(invoice),
    invoice.taxId,
    `${invoice.district}/${invoice.city}`,
    invoice.plate,
    invoice.phone,
    formatMoney(invoice.net),
    formatMoney(invoice.vat),
    formatMoney(invoice.total),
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
  const queue = () => {
    clearTimeout(archiveTimer);
    archiveTimer = setTimeout(() => {
      refreshArchiveFromServer().catch((error) => toast(error instanceof Error ? error.message : "Arşiv yüklenemedi."));
    }, 250);
  };
  [nodes.archiveStartDate, nodes.archiveEndDate, nodes.archiveFirmFilter, nodes.archiveSearch].forEach((node) => {
    node.addEventListener("input", queue);
    node.addEventListener("change", queue);
  });
  nodes.exportCsvBtn.addEventListener("click", exportArchiveCsv);
  nodes.deleteSelectedBtn.addEventListener("click", () => { void deleteSelectedInvoices(); });
  nodes.queueSelectedBtn.addEventListener("click", () => openGibDialog([...selectedInvoiceIds]));
  nodes.selectAllInvoices.addEventListener("change", handleSelectAllInvoices);
  nodes.invoiceTableBody.addEventListener("click", handleInvoiceAction);
  nodes.invoiceTableBody.addEventListener("change", handleInvoiceSelection);
  nodes.dialogCloseBtn.addEventListener("click", () => nodes.invoiceDialog.close());
  nodes.dialogPdfBtn.addEventListener("click", () => {
    const invoice = findInvoice(activeInvoiceId);
    if (invoice) void downloadInvoicePdf(invoice);
  });
  nodes.gibForm.addEventListener("submit", (event) => { void submitGibDrafts(event); });
  nodes.gibTestUserBtn.addEventListener("click", () => { void loadGibTestUser(); });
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
  nodes.archiveStartDate.value = savedDate || localDateValue();
  nodes.archiveEndDate.value = savedDate || localDateValue();
  if (['created', 'updated'].includes(saved)) {
    const message = saved === 'updated' ? 'Fatura taslağı güncellendi.' : 'Fatura taslağı kaydedildi.';
    const review = pageParams.get('review') === '1';
    showNotice(document.querySelector('#archiveNotice'), review ? `${message} Kontrol bekleyen alanları düzenleyebilirsiniz.` : message, review ? 'warning' : 'success');
    for (const key of ['saved', 'review', 'date']) pageParams.delete(key);
    history.replaceState(null, '', `${location.pathname}${pageParams.size ? `?${pageParams}` : ''}${location.hash}`);
  }
  try {
    firms = await loadFirms();
    renderFirmFilter();
    await loadGibStatus();
    bindArchive();
    await refreshArchiveFromServer();
    await revealRequestedInvoice();
  } catch (error) {
    toast(error instanceof Error ? error.message : "Faturalar yüklenemedi.");
  }
  paintIcons();
}

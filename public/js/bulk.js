import {
  extractSpreadsheetGid,
  extractSpreadsheetId,
  filterGoogleSheetRowsByDate,
  mapGoogleSheetRows,
  parseSheetClipboard,
} from "/sheet-mapper.mjs";
import {
  DEFAULT_TAX_ID,
  api,
  buildInvoiceRecord,
  calculateTotals,
  customerDisplayName,
  displayUpper,
  escapeHtml,
  formatDate,
  formatMoney,
  issuerDetailsFromDraft,
  loadFirms,
  localDateValue,
  normalizeText,
  paintIcons,
  requireSession,
  toast,
  withLocalDetails,
} from "./common.js";
import { FIELD_LABELS, fieldRulesOf } from "./fields.js";
import {
  detectPlate,
  normalizePhone,
  parseBulkText,
  parseTurkishNumber,
  revalidateDrafts,
  setParserFirms,
  sheetRowToDraft,
  splitName,
} from "./parse.js";

const sampleInput = `155081
35DC7137
1585
M TEKRARI
Merkez 15:15
07.08.2026
5365871613
BARIŞ GÖZÜBOZ
KIRIKKALE
TC:aaaa
TÜREV

854898
34PFU317
İST. SAMANDIRA
İZZET AYAĞ(ö)
12.08.2026
14.30
5379739438
TÜREV VKN
2895
TC aaaaaaaaa

808623
35CPH719
İZMİR ALİAĞA
7 AĞUSTOS 09:45
CEMYIL YEŞİLYURT
Yeni-905548708727
İKRADOR VKN
2895 TL

16BUM951
13.08.2026
Kestel
2895
BURSA
13.07.2026
10.00
006204
5419047477
FEVZİ ÜNVER
İKRADOR
TC:24397745832
KESTEL`;

const SHEET_GRID_COLUMNS = ["timestamp", "plate", "city", "district", "firstName", "lastName", "phone", "taxId", "total", "issuer"];
const SHEET_GRID_HEADERS = [
  "Zaman damgası", "Plaka", "Şehir", "İstasyon", "Ödeme yapan kişi adı",
  "Ödeme yapan kişi soy adı", "Telefon numarası", "TC Kimlik No", "Tutar", "Satış kanalı",
];
const FULL_SHEET_HEADERS = [
  "Zaman damgası", "PERSONEL ADI", "RUHSAT SERİ NO", "PLAKA", "ŞEHİR", "TARİH", "SAAT", "İSTASYON",
  "ÇAĞRI KANALI", "ÖDEME YAPAN KİŞİ ADI", "ÖDEME YAPAN KİŞİ SOY ADI", "RANDEVUYA GİDECEK KİŞİ ADI SOY ADI",
  "TELEFON NUMARASI", "TC KİMLİK NO", "TUTAR", "MAİL ADRESİ", "SATIŞ KANALI", "MUAYENE TÜRÜ",
];

let firms = [];
let invoices = [];
let parsedDrafts = [];
let googleSheetsConfig = { configured: false, clientId: "" };
let googleSheetsAccessToken = "";
let googleSheetsTokenExpiresAt = 0;
let sheetsImportMode = "paste";
let sheetsGridRows = [];

const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const nodes = {
  bulkDate: document.querySelector("#bulkDate"),
  bulkDefaultFirm: document.querySelector("#bulkDefaultFirm"),
  bulkInput: document.querySelector("#bulkInput"),
  parseBulkBtn: document.querySelector("#parseBulkBtn"),
  openSheetsBtn: document.querySelector("#openSheetsBtn"),
  saveParsedBtn: document.querySelector("#saveParsedBtn"),
  loadSampleBtn: document.querySelector("#loadSampleBtn"),
  selectAllParsedBtn: document.querySelector("#selectAllParsedBtn"),
  clearParsedBtn: document.querySelector("#clearParsedBtn"),
  parsedTableBody: document.querySelector("#parsedTableBody"),
  sheetsDialog: document.querySelector("#sheetsDialog"),
  sheetsForm: document.querySelector("#sheetsForm"),
  sheetsPasteFields: document.querySelector("#sheetsPasteFields"),
  sheetsPasteGrid: document.querySelector("#sheetsPasteGrid"),
  sheetsPasteGridBody: document.querySelector("#sheetsPasteGridBody"),
  sheetsGridCount: document.querySelector("#sheetsGridCount"),
  sheetsGridClearBtn: document.querySelector("#sheetsGridClearBtn"),
  sheetsLinkFields: document.querySelector("#sheetsLinkFields"),
  sheetsUrl: document.querySelector("#sheetsUrl"),
  sheetsTabName: document.querySelector("#sheetsTabName"),
  sheetsFilterDate: document.querySelector("#sheetsFilterDate"),
  sheetsFormStatus: document.querySelector("#sheetsFormStatus"),
  sheetsImportBtn: document.querySelector("#sheetsImportBtn"),
  sheetsImportLabel: document.querySelector("#sheetsImportLabel"),
  sheetsCloseBtn: document.querySelector("#sheetsCloseBtn"),
  sheetsSecondaryCloseBtn: document.querySelector("#sheetsSecondaryCloseBtn"),
};

function openSheetsDialog() {
  setSheetsImportMode("paste");
  renderSheetsGrid();
  nodes.sheetsDialog.showModal();
  nodes.sheetsPasteGrid.focus();
}

async function importGoogleSheet(event) {
  event.preventDefault();
  if (sheetsImportMode === "paste") {
    importPastedSheetData();
    return;
  }

  const spreadsheetId = extractSpreadsheetId(nodes.sheetsUrl.value);
  if (!spreadsheetId) {
    nodes.sheetsFormStatus.textContent = "Geçerli bir Google Sheets bağlantısı girin.";
    return;
  }
  if (!googleSheetsConfig.configured || !googleSheetsConfig.clientId) {
    nodes.sheetsFormStatus.textContent = "Google OAuth istemci kimliği ayarlanmadan özel tablo okunamaz.";
    return;
  }

  setSheetsImportBusy(true, "Google hesabı bekleniyor...");
  try {
    const accessToken = await authorizeGoogleSheets();
    const range = await resolveGoogleSheetRange(spreadsheetId, nodes.sheetsUrl.value, nodes.sheetsTabName.value, accessToken);
    setSheetsImportBusy(true, "Satırlar okunuyor...");

    const endpoint = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`;
    const response = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) {
        googleSheetsAccessToken = "";
        googleSheetsTokenExpiresAt = 0;
      }
      throw new Error(payload?.error?.message || "Google Sheets verileri alınamadı.");
    }

    const rows = mapGoogleSheetRows(payload.values, { spreadsheetId, range, defaultTaxId: DEFAULT_TAX_ID });
    completeSheetsImport(rows, "Google Sheets");
  } catch (error) {
    nodes.sheetsFormStatus.textContent = googleSheetsErrorMessage(error);
  } finally {
    setSheetsImportBusy(false);
  }
}

function importPastedSheetData() {
  nodes.sheetsFormStatus.textContent = "";
  try {
    const populatedRows = sheetsGridRows.filter(hasSheetsGridData);
    if (!populatedRows.length) throw new Error("Sheet hücrelerini tabloya yapıştırın.");
    const values = [SHEET_GRID_HEADERS, ...populatedRows.map((row) => SHEET_GRID_COLUMNS.map((field) => row[field] || ""))];
    const rows = mapGoogleSheetRows(values, {
      defaultTaxId: DEFAULT_TAX_ID,
      range: "PASTE",
      sourceType: "sheet-paste",
      sourceKeyPrefix: "SHEET_PASTE",
    });
    completeSheetsImport(rows, "Yapıştırılan veriler");
  } catch (error) {
    nodes.sheetsFormStatus.textContent = googleSheetsErrorMessage(error);
  }
}

function handleSheetsGridPaste(event) {
  const text = event.clipboardData?.getData("text/plain") || "";
  if (!text.trim()) return;
  event.preventDefault();
  nodes.sheetsFormStatus.textContent = "";
  try {
    const pastedValues = preparePastedSheetValues(parseSheetClipboard(text));
    const mappedRows = mapGoogleSheetRows(pastedValues, {
      defaultTaxId: DEFAULT_TAX_ID,
      range: "GRID",
      sourceType: "sheet-paste",
      sourceKeyPrefix: "SHEET_GRID",
    });
    sheetsGridRows = mappedRows.map(sheetMappedRowToGridRow);
    renderSheetsGrid();
    nodes.sheetsFormStatus.textContent = `${sheetsGridRows.length} satır hücrelere yerleştirildi.`;
  } catch (error) {
    nodes.sheetsFormStatus.textContent = googleSheetsErrorMessage(error);
  }
}

function preparePastedSheetValues(values) {
  if (!values.length) return values;
  const firstRow = values[0].map((cell) => normalizeText(cell));
  const hasHeaders = firstRow.includes("ZAMAN DAMGASI")
    && firstRow.some((cell) => cell === "SATIS KANALI")
    && firstRow.some((cell) => cell.includes("ODEME YAPAN KISI"));
  if (hasHeaders) return values;

  const width = Math.max(...values.map((row) => row.length));
  if (width >= FULL_SHEET_HEADERS.length) return [FULL_SHEET_HEADERS, ...values];
  if (width >= SHEET_GRID_HEADERS.length) return [SHEET_GRID_HEADERS, ...values];
  return values;
}

function sheetMappedRowToGridRow(row) {
  return {
    timestamp: row.timestamp || formatDate(row.issueDate),
    plate: row.plate || "",
    city: row.city || "",
    district: row.district || "",
    firstName: row.firstName || "",
    lastName: row.lastName || "",
    phone: row.phone || "",
    taxId: row.taxId || DEFAULT_TAX_ID,
    total: row.total || "",
    issuer: row.issuer || "",
  };
}

function renderSheetsGrid() {
  const rows = sheetsGridRows.length ? sheetsGridRows : Array.from({ length: 6 }, () => ({}));
  nodes.sheetsPasteGridBody.innerHTML = rows.map((row, rowIndex) => `
    <tr data-grid-row="${rowIndex}">
      <td>${rowIndex + 1}</td>
      ${SHEET_GRID_COLUMNS.map((field) => `<td contenteditable="true" data-grid-field="${field}" spellcheck="false">${escapeHtml(row[field] || "")}</td>`).join("")}
    </tr>`).join("");
  updateSheetsGridCount();
}

function handleSheetsGridEdit(event) {
  const cell = event.target.closest("[data-grid-field]");
  const row = cell?.closest("[data-grid-row]");
  if (!cell || !row) return;
  const rowIndex = Number(row.dataset.gridRow);
  while (sheetsGridRows.length <= rowIndex) sheetsGridRows.push({});
  sheetsGridRows[rowIndex][cell.dataset.gridField] = cell.textContent.replace(/\s+/g, " ").trim();
  updateSheetsGridCount();
}

function hasSheetsGridData(row) {
  return SHEET_GRID_COLUMNS.some((field) => String(row?.[field] || "").trim());
}

function updateSheetsGridCount() {
  const count = sheetsGridRows.filter(hasSheetsGridData).length;
  nodes.sheetsGridCount.textContent = `${count} satır`;
}

function clearSheetsGrid() {
  sheetsGridRows = [];
  renderSheetsGrid();
  nodes.sheetsFormStatus.textContent = "";
  nodes.sheetsPasteGrid.focus();
}

function completeSheetsImport(rows, sourceLabel) {
  const filterDate = nodes.sheetsFilterDate.value;
  if (!filterDate) throw new Error("Kesilecek kayıt tarihini seçin.");
  const selectedRows = filterGoogleSheetRowsByDate(rows, filterDate);
  if (!rows.length) throw new Error("Aktarılabilecek dolu Sheet satırı bulunamadı.");
  if (!selectedRows.length) throw new Error(`${formatDate(filterDate)} tarihli Sheet kaydı bulunamadı.`);

  parsedDrafts = selectedRows.map((row, index) => sheetRowToDraft(row, index + 1));
  revalidateDrafts(parsedDrafts, invoices);
  renderParsedTable();
  nodes.saveParsedBtn.disabled = parsedDrafts.length === 0;
  nodes.sheetsDialog.close();
  const skipped = rows.length - selectedRows.length;
  toast(skipped
    ? `${selectedRows.length} kayıt çözümlendi, diğer tarihlerdeki ${skipped} kayıt atlandı.`
    : `${selectedRows.length} ${sourceLabel} satırı çözümlendi.`);
}

async function resolveGoogleSheetRange(spreadsheetId, sheetUrl, tabName, accessToken) {
  const explicitName = String(tabName || "").trim();
  if (explicitName) return `'${explicitName.replaceAll("'", "''")}'!A:R`;

  const gid = extractSpreadsheetGid(sheetUrl);
  if (!gid) return "A:R";
  const endpoint = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(sheetId,title)`;
  const response = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message || "Google Sheets sayfaları alınamadı.");
  const sheet = (payload.sheets || []).find((item) => String(item?.properties?.sheetId) === gid);
  if (!sheet?.properties?.title) throw new Error("Bağlantıda seçili Google Sheets sayfası bulunamadı.");
  return `'${String(sheet.properties.title).replaceAll("'", "''")}'!A:R`;
}

function setSheetsImportMode(mode) {
  sheetsImportMode = mode === "link" ? "link" : "paste";
  $$("[data-sheets-mode]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.sheetsMode === sheetsImportMode);
  });
  nodes.sheetsPasteFields.classList.toggle("is-hidden", sheetsImportMode !== "paste");
  nodes.sheetsLinkFields.classList.toggle("is-hidden", sheetsImportMode !== "link");
  nodes.sheetsImportLabel.textContent = sheetsImportMode === "paste" ? "Verileri Çözümle" : "Google'a Bağlan ve Getir";
  nodes.sheetsFormStatus.textContent = sheetsImportMode === "link" && !googleSheetsConfig.configured
    ? "Google bağlantısı henüz ayarlanmadı."
    : "";
}

async function authorizeGoogleSheets() {
  if (googleSheetsAccessToken && googleSheetsTokenExpiresAt > Date.now() + 60_000) return googleSheetsAccessToken;
  await loadGoogleIdentityServices();

  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: googleSheetsConfig.clientId,
      scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
      callback: (response) => {
        if (!response?.access_token) {
          reject(new Error(response?.error_description || "Google hesabına bağlanılamadı."));
          return;
        }
        googleSheetsAccessToken = response.access_token;
        googleSheetsTokenExpiresAt = Date.now() + (Number(response.expires_in) || 3600) * 1000;
        resolve(googleSheetsAccessToken);
      },
      error_callback: (error) => reject(new Error(error?.message || "Google giriş penceresi kapatıldı.")),
    });
    client.requestAccessToken({ prompt: "select_account" });
  });
}

function loadGoogleIdentityServices() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  const existing = document.querySelector("script[data-google-identity]");
  if (existing) {
    return new Promise((resolve, reject) => {
      existing.addEventListener("load", resolve, { once: true });
      existing.addEventListener("error", () => reject(new Error("Google bağlantı bileşeni yüklenemedi.")), { once: true });
    });
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.dataset.googleIdentity = "true";
    script.addEventListener("load", resolve, { once: true });
    script.addEventListener("error", () => reject(new Error("Google bağlantı bileşeni yüklenemedi.")), { once: true });
    document.head.append(script);
  });
}

function setSheetsImportBusy(busy, status = "") {
  nodes.sheetsImportBtn.disabled = busy;
  nodes.sheetsImportLabel.textContent = busy
    ? "Bekleyin"
    : sheetsImportMode === "paste" ? "Verileri Çözümle" : "Google'a Bağlan ve Getir";
  if (status) nodes.sheetsFormStatus.textContent = status;
}

function googleSheetsErrorMessage(error) {
  const message = error instanceof Error ? error.message : "Google Sheets verileri alınamadı.";
  if (/403|permission|access|forbidden|izin/i.test(message)) return "Bu Google hesabının tabloyu görüntüleme izni yok veya Sheets API etkin değil.";
  if (/404|not found|bulunamad/i.test(message)) return "Google Sheets dosyası veya yazılan sayfa adı bulunamadı.";
  return message;
}


const SECTOR_COLUMNS = [
  { code: "adres", field: "address", label: "Adres" },
  { code: "plaka", field: "plate", label: "Plaka" },
  { code: "telefon", field: "phone", label: "Tel" },
  { code: "satis_kanali", field: "salesChannel", label: FIELD_LABELS.satis_kanali },
  { code: "hizmet", field: "serviceName", label: "Hizmet" },
];

function rulesForDraft(draft) {
  return fieldRulesOf(firms.find((firm) => firm.key === draft.issuerKey));
}

function visibleSectorColumns() {
  const involved = parsedDrafts.length
    ? parsedDrafts.map((draft) => firms.find((firm) => firm.key === draft.issuerKey))
    : firms;
  const source = involved.length ? involved : [null];
  return SECTOR_COLUMNS.filter((column) => source.some((firm) => fieldRulesOf(firm)[column.code].shown));
}

function sectorValue(draft, field) {
  if (field === "address") return [draft.district, draft.city].filter(Boolean).join("/");
  if (field === "plate") return draft.plate;
  if (field === "phone") return draft.phone;
  if (field === "salesChannel") return draft.salesChannel;
  if (field === "serviceName") return draft.serviceName;
  return "";
}

function renderParsedTable() {
  const columns = visibleSectorColumns();
  const head = document.querySelector("#parsedTableHead");
  if (head) {
    head.innerHTML = `<tr>
      <th class="u-tiny"></th>
      <th>Durum</th>
      <th>Firma</th>
      <th>Ad Soyad</th>
      <th>TC/VKN</th>
      ${columns.map((column) => `<th${column.field === "total" ? " class=\"u-num\"" : ""}>${escapeHtml(column.label)}</th>`).join("")}
      <th class="u-num">Toplam</th>
    </tr>`;
  }
  const colspan = 6 + columns.length;
  if (!parsedDrafts.length) {
    nodes.parsedTableBody.innerHTML = `<tr><td colspan="${colspan}" class="u-muted">Kayıt yok.</td></tr>`;
    return;
  }

  nodes.parsedTableBody.innerHTML = parsedDrafts
    .map((draft) => {
      const statusClass = draft.warnings.length ? "chip--warn" : "chip--ok";
      const rules = rulesForDraft(draft);
      const sectorCells = columns.map((column) => {
        if (!rules[column.code].shown) return `<td class="u-muted">—</td>`;
        return `<td>${editable(sectorValue(draft, column.field), column.field)}</td>`;
      }).join("");
      return `<tr data-id="${draft.id}">
        <td><input type="checkbox" ${draft.selected ? "checked" : ""} /></td>
        <td><span class="chip ${statusClass}" title="${escapeHtml(draft.warnings.join(", "))}">${draft.warnings.length ? "Kontrol" : "Hazır"}</span></td>
        <td>${editable(draft.issuerKey, "issuerKey")}</td>
        <td>${editable(customerDisplayName(draft), "name")}</td>
        <td>${editable(draft.taxId, "taxId")}</td>
        ${sectorCells}
        <td class="u-num">${editable(formatMoney(draft.total), "total")}</td>
      </tr>`;
    })
    .join("");
}

function editable(value, field) {
  return `<div class="table__edit" contenteditable="true" data-field="${field}">${escapeHtml(value || "")}</div>`;
}

function handleParsedEdit(event) {
  const target = event.target.closest("[data-field]");
  if (!target) return;
  const row = target.closest("tr");
  const draft = parsedDrafts.find((item) => item.id === row.dataset.id);
  if (!draft) return;

  const value = target.textContent.trim();
  const field = target.dataset.field;
  if (field === "name") {
    if (draft.customerType === "company") {
      draft.title = displayUpper(value);
    } else {
      const parts = splitName(value);
      draft.firstName = parts.firstName;
      draft.lastName = parts.lastName;
    }
  } else if (field === "taxId") {
    const taxId = value.replace(/\D/g, "");
    draft.taxId = taxId || DEFAULT_TAX_ID;
    draft.taxIdProvided = Boolean(taxId) && taxId !== DEFAULT_TAX_ID;
    draft.taxIdConfirmed = draft.taxId === DEFAULT_TAX_ID;
    if (taxId.length === 10) {
      draft.customerType = "company";
      draft.title = draft.title || customerDisplayName(draft);
    } else if (taxId.length === 11) {
      draft.customerType = "person";
    }
  } else if (field === "address") {
    const [district, city] = value.split("/").map((part) => displayUpper(part || ""));
    draft.district = district;
    draft.city = city;
    draft.addressDetected = Boolean(district && city);
  } else if (field === "total") {
    draft.total = parseTurkishNumber(value);
    Object.assign(draft, calculateTotals(draft.total, draft.vatRate));
  } else if (field === "plate") {
    draft.plate = detectPlate([value]);
  } else if (field === "phone") {
    draft.phone = normalizePhone(value.replace(/\D/g, ""));
  } else if (field === "salesChannel") {
    draft.salesChannel = displayUpper(value);
  } else if (field === "serviceName") {
    draft.serviceName = value;
  } else if (field === "issuerKey") {
    draft.issuerKey = displayUpper(value);
  } else {
    draft[field] = value;
  }
  revalidateDrafts(parsedDrafts, invoices);
}

function handleParsedCheck(event) {
  const row = event.target.closest("tr");
  const draft = parsedDrafts.find((item) => item.id === row?.dataset.id);
  if (draft) draft.selected = event.target.checked;
}

function renderFirmOptions() {
  const current = nodes.bulkDefaultFirm.value;
  const saved = firms.filter((firm) => firm.id);
  nodes.bulkDefaultFirm.innerHTML = `<option value="">Otomatik</option>${saved.map((firm) => `<option value="${escapeHtml(firm.key)}">${escapeHtml(firm.name)}</option>`).join("")}`;
  if (current && saved.some((firm) => firm.key === current)) nodes.bulkDefaultFirm.value = current;
}

async function loadGoogleSheetsConfig() {
  try {
    googleSheetsConfig = await api("/api/google-sheets/config");
  } catch {
    googleSheetsConfig = { configured: false, clientId: "" };
  }
}

async function saveSelectedDrafts() {
  setParserFirms(firms);
  revalidateDrafts(parsedDrafts, invoices);
  renderParsedTable();
  const selected = parsedDrafts.filter((draft) => draft.selected);
  if (!selected.length) {
    toast("Seçili kayıt yok.");
    return;
  }
  const duplicates = selected.filter((draft) => draft.duplicate);
  const candidates = selected.filter((draft) => !draft.duplicate);
  if (!candidates.length) {
    toast(`${duplicates.length} mükerrer kayıt taslaklara aktarılmadı.`);
    return;
  }
  const records = candidates.map((draft, index) => buildInvoiceRecord({
    ...draft,
    ...issuerDetailsFromDraft(draft, firms),
  }, invoices, index));
  nodes.saveParsedBtn.disabled = true;
  try {
    const payload = await api("/api/faturalar", { method: "POST", body: JSON.stringify({ invoices: records }) });
    const saved = payload.invoices.map((invoice, index) => withLocalDetails(invoice, records[index]));
    invoices = [...saved, ...invoices];
    parsedDrafts = parsedDrafts.filter((draft) => !candidates.some((candidate) => candidate.id === draft.id));
    revalidateDrafts(parsedDrafts, invoices);
    renderParsedTable();
    toast(duplicates.length
      ? `${saved.length} taslak kaydedildi, ${duplicates.length} mükerrer kayıt atlandı.`
      : `${saved.length} fatura taslağı kaydedildi.`);
  } catch (error) {
    toast(error instanceof Error ? error.message : "Faturalar kaydedilemedi.");
  } finally {
    nodes.saveParsedBtn.disabled = parsedDrafts.length === 0;
  }
}

function bindBulk() {
  nodes.parseBulkBtn.addEventListener("click", () => {
    setParserFirms(firms);
    parsedDrafts = parseBulkText(nodes.bulkInput.value, nodes.bulkDate.value, nodes.bulkDefaultFirm.value, invoices);
    renderParsedTable();
    nodes.saveParsedBtn.disabled = parsedDrafts.length === 0;
    toast(`${parsedDrafts.length} kayıt çözümlendi.`);
  });
  nodes.openSheetsBtn.addEventListener("click", openSheetsDialog);
  nodes.sheetsForm.addEventListener("submit", (event) => { void importGoogleSheet(event); });
  nodes.sheetsPasteGrid.addEventListener("paste", handleSheetsGridPaste);
  nodes.sheetsPasteGridBody.addEventListener("input", handleSheetsGridEdit);
  nodes.sheetsGridClearBtn.addEventListener("click", clearSheetsGrid);
  $$("[data-sheets-mode]").forEach((button) => {
    button.addEventListener("click", () => setSheetsImportMode(button.dataset.sheetsMode));
  });
  [nodes.sheetsCloseBtn, nodes.sheetsSecondaryCloseBtn].forEach((button) => {
    button.addEventListener("click", () => nodes.sheetsDialog.close());
  });
  nodes.saveParsedBtn.addEventListener("click", () => { void saveSelectedDrafts(); });
  nodes.loadSampleBtn.addEventListener("click", () => {
    nodes.bulkInput.value = sampleInput;
    toast("Örnek kayıtlar yüklendi.");
  });
  nodes.selectAllParsedBtn.addEventListener("click", () => {
    parsedDrafts = parsedDrafts.map((draft) => ({ ...draft, selected: true }));
    renderParsedTable();
  });
  nodes.clearParsedBtn.addEventListener("click", () => {
    parsedDrafts = [];
    renderParsedTable();
    nodes.saveParsedBtn.disabled = true;
  });
  nodes.parsedTableBody.addEventListener("input", handleParsedEdit);
  nodes.parsedTableBody.addEventListener("change", handleParsedCheck);
  nodes.parsedTableBody.addEventListener("focusout", () => renderParsedTable());
}

const sessionUser = await requireSession();
if (sessionUser) {
  nodes.bulkDate.value = localDateValue();
  try {
    firms = await loadFirms();
    setParserFirms(firms);
    invoices = (await api("/api/faturalar")).invoices || [];
    await loadGoogleSheetsConfig();
  } catch (error) {
    toast(error instanceof Error ? error.message : "Toplu kesim verileri yüklenemedi.");
  }
  renderFirmOptions();
  renderParsedTable();
  bindBulk();
  paintIcons();
  if (new URLSearchParams(location.search).has("sheets")) {
    history.replaceState({}, "", "bulk.html");
    openSheetsDialog();
  }
}

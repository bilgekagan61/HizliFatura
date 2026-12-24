// Ham metin ve tablo verilerini önizleme, düzenleme ve toplu taslak kaydı akışına bağlar.
import { confirmedInvoices } from './invoice-submission.js';
import {
  mapEditedSheetRows,
  mapSheetGridColumn,
  moveSheetGridColumn,
  parseSheetClipboard,
  prepareSheetGrid,
  removeSheetGridColumn,
  REQUIRED_SHEET_FIELDS,
  SHEET_FIELDS,
} from "/sheet-mapper.mjs";
import {
  DEFAULT_TAX_ID,
  api,
  buildBulkInvoiceRecord,
  customerDisplayName,
  escapeHtml,
  formatDate,
  formatMoney,
  issuerDetailsFromDraft,
  localDateValue,
  paintIcons,
  requireSession,
  toast,
  withLocalDetails,
} from "./common.js";
import { FIELD_LABELS, fieldRulesOf, isSheetDraft } from "./fields.js";
import { invoiceNote } from './invoice-details.js';
import { applyDraftEdits, draftSummary, filterDrafts, loadBulkData } from './bulk-review.js';
import { bindSheetColumnDrag } from './sheet-column-drag.js';
import {
  buildInvoiceDuplicateIndex,
  parseBulkText,
  revalidateIndexedDrafts,
  setParserFirms,
  sheetRowToDraft,
} from "./parse.js";

const sampleInput = `900001
ÖRNEK ALICI
1200 TL

900002
DENEME ALICI
2400 TL`;

const SHEET_PAGE_SIZE = 40;
const DRAFT_PAGE_SIZE = 40;
const BULK_LOADING_MESSAGE = "Firma ve taslak bilgileri yükleniyor…";

let firms = [];
let invoices = [];
let duplicateIndex = buildInvoiceDuplicateIndex(invoices);
let parsedDrafts = [];
let draftFilter = 'all';
let draftPage = 0;
let bulkDataState = 'loading';
let editingDraftId = '';
let savingDrafts = false;
let sheetsPage = 0;
let editingSheetColumn = null;
let cancelSheetColumnDrag;
let sheetsGrid = prepareSheetGrid([]);

const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const nodes = {
  bulkDate: document.querySelector("#bulkDate"),
  bulkDefaultFirm: document.querySelector("#bulkDefaultFirm"),
  bulkSeparator: document.querySelector("#bulkSeparator"),
  bulkServiceName: document.querySelector("#bulkServiceName"),
  bulkInput: document.querySelector("#bulkInput"),
  parseBulkBtn: document.querySelector("#parseBulkBtn"),
  openSheetsBtn: document.querySelector("#openSheetsBtn"),
  saveParsedBtn: document.querySelector("#saveParsedBtn"),
  loadSampleBtn: document.querySelector("#loadSampleBtn"),
  selectAllParsedBtn: document.querySelector("#selectAllParsedBtn"),
  clearParsedBtn: document.querySelector("#clearParsedBtn"),
  draftPreviewTitle: document.querySelector("#draftPreviewTitle"),
  parsedTableBody: document.querySelector("#parsedTableBody"),
  draftPager: document.querySelector("#draftPager"),
  draftPreviousPage: document.querySelector("#draftPreviousPage"),
  draftNextPage: document.querySelector("#draftNextPage"),
  draftPageLabel: document.querySelector("#draftPageLabel"),
  draftEditDialog: document.querySelector('#draftEditDialog'),
  draftEditForm: document.querySelector('#draftEditForm'),
  sheetsDialog: document.querySelector("#sheetsDialog"),
  sheetsForm: document.querySelector("#sheetsForm"),
  sheetsImportBtn: document.querySelector("#sheetsImportBtn"),
  sheetsServiceName: document.querySelector("#sheetsServiceName"),
  sheetsHeaderMode: document.querySelector("#sheetsHeaderMode"),
  sheetsPasteGrid: document.querySelector("#sheetsPasteGrid"),
  sheetsGridHeader: document.querySelector("#sheetsGridHeader"),
  sheetsColumnDialog: document.querySelector("#sheetsColumnDialog"),
  sheetsColumnForm: document.querySelector("#sheetsColumnForm"),
  sheetsRemoveColumnBtn: document.querySelector("#sheetsRemoveColumnBtn"),
  sheetsCancelColumnBtn: document.querySelector("#sheetsCancelColumnBtn"),
  sheetsPasteGridBody: document.querySelector("#sheetsPasteGridBody"),
  sheetsGridCount: document.querySelector("#sheetsGridCount"),
  sheetsGridPager: document.querySelector("#sheetsGridPager"),
  sheetsPageLabel: document.querySelector("#sheetsPageLabel"),
  sheetsPreviousPage: document.querySelector("#sheetsPreviousPage"),
  sheetsNextPage: document.querySelector("#sheetsNextPage"),
  sheetsAddColumnBtn: document.querySelector("#sheetsAddColumnBtn"),
  sheetsAddRowBtn: document.querySelector("#sheetsAddRowBtn"),
  sheetsGridClearBtn: document.querySelector("#sheetsGridClearBtn"),
  sheetsFormStatus: document.querySelector("#sheetsFormStatus"),
  sheetsCloseBtn: document.querySelector("#sheetsCloseBtn"),
  sheetsSecondaryCloseBtn: document.querySelector("#sheetsSecondaryCloseBtn"),
};

function openSheetsDialog() {
  sheetsPage = 0;
  nodes.sheetsFormStatus.textContent = bulkDataState === 'loading' ? BULK_LOADING_MESSAGE : "";
  nodes.sheetsServiceName.value = nodes.bulkServiceName.value;
  renderSheetsGrid();
  nodes.sheetsDialog.showModal();
  nodes.sheetsPasteGrid.focus();
}

function updateServiceName(value) {
  const serviceName = value.trim().replace(/\s+/g, " ");
  nodes.bulkServiceName.value = serviceName;
  nodes.sheetsServiceName.value = serviceName;
  for (const draft of parsedDrafts) draft.serviceName = serviceName;
  revalidateIndexedDrafts(parsedDrafts, duplicateIndex);
  renderParsedTable();
}

// Düzenlenen tablo sütunlarını fatura alanlarına eşleyerek önizleme kayıtlarına dönüştürür.
function importEditedSheetData(event) {
  event.preventDefault();
  if (bulkDataState !== 'ready' || savingDrafts) return;
  nodes.sheetsFormStatus.textContent = "";
  try {
    const rows = mapEditedSheetRows(sheetsGrid, { defaultTaxId: DEFAULT_TAX_ID });
    if (!rows.length) throw new Error("Fatura alanlarına eşlenmiş dolu bir satır ekleyin.");
    setDraftFilter("all");
    parsedDrafts = rows.map((row, index) => sheetRowToDraft(row, index + 1));
    updateServiceName(nodes.sheetsServiceName.value);
    nodes.sheetsDialog.close();
    nodes.draftPreviewTitle.focus();
    toast(`${rows.length} Sheets kaydı çözümlendi.`);
  } catch (error) {
    nodes.sheetsFormStatus.textContent = error.message;
  }
}

// Panodaki hücreleri yapıştırılan konumdan itibaren tabloya yerleştirir.
function handleSheetsGridPaste(event) {
  if (event.target.closest("input, select")) return;
  const text = event.clipboardData?.getData("text/plain") || "";
  if (!text.trim()) return;
  const cell = event.target.closest("[data-sheet-cell]");
  if (cell && !/[\t\r\n]/.test(text)) return;
  event.preventDefault();
  const values = parseSheetClipboard(text);
  if (!values.length) return;
  const grid = sheetsGrid;
  const prepared = prepareSheetGrid(values, nodes.sheetsHeaderMode.value);
  const pasteIntoGrid = cell && !prepared.hasHeader
    && (grid.rows.some(hasSheetsGridData) || prepared.columns.length <= grid.columns.length);
  if (pasteIntoGrid) {
    const startRow = Number(cell.closest("[data-grid-row]").dataset.gridRow);
    const startCol = Number(cell.dataset.sheetCell);
    values.forEach((valuesRow, offset) => {
      const index = startRow + offset;
      grid.rows[index] ||= [];
      valuesRow.forEach((value, column) => { grid.rows[index][startCol + column] = value; });
    });
    const width = startCol + values.reduce((max, row) => Math.max(max, row.length), 0);
    while (grid.columns.length < width) grid.columns.push({ label: `Sütun ${grid.columns.length + 1}`, field: "" });
  } else {
    sheetsGrid = prepared;
    sheetsPage = 0;
  }
  renderSheetsGrid();
  nodes.sheetsPasteGrid.focus();
  nodes.sheetsFormStatus.textContent = `${values.length - (prepared.hasHeader && !pasteIntoGrid ? prepared.firstDataRow - 1 : 0)} satır tabloya yapıştırıldı.`;
}

function sheetColumnLabel(column) {
  return REQUIRED_SHEET_FIELDS.includes(column.field) ? SHEET_FIELDS[column.field] : column.label;
}

// Sütun başlıklarını, düzenleme düğmelerini ve tablo hücrelerini oluşturur.
function renderSheetsGrid() {
  cancelSheetColumnDrag?.();
  const grid = sheetsGrid;
  nodes.sheetsGridHeader.innerHTML = `<th scope="col" class="sheets__index">#</th>${grid.columns.map((column, index) => {
    const required = REQUIRED_SHEET_FIELDS.includes(column.field);
    const title = escapeHtml(sheetColumnLabel(column));
    const label = required
      ? `<span class="sheets__column-label" title="${title}">${title}</span><span class="sheets__column-lock" role="img" aria-label="Zorunlu sütun"></span>`
      : `<button type="button" class="sheets__column-label sheets__column-edit" data-sheet-edit aria-label="${title} sütununu düzenle" title="${title} sütununu düzenle">${title}</button>`;
    return `<th scope="col" data-sheet-column="${index}">
      <div class="sheets__column-box${required ? ' is-required' : ''}">
        <button type="button" class="sheets__column-handle" data-sheet-handle aria-label="${title} sütununu taşı" aria-describedby="sheetsReorderHint" title="Sürükleyerek taşı">
          <span class="sheets__grip" aria-hidden="true">${'<i></i>'.repeat(6)}</span>
        </button>
        ${label}
      </div>
    </th>`;
  }).join("")}`;
  renderSheetsRows();
}

function renderSheetsRows() {
  const grid = sheetsGrid;
  const totalRows = Math.max(grid.rows.length, 6);
  const pageCount = Math.ceil(totalRows / SHEET_PAGE_SIZE);
  sheetsPage = Math.max(0, Math.min(sheetsPage, pageCount - 1));
  const first = sheetsPage * SHEET_PAGE_SIZE;
  const count = Math.min(SHEET_PAGE_SIZE, totalRows - first);
  nodes.sheetsPasteGridBody.innerHTML = Array.from({ length: count }, (_, offset) => {
    const rowIndex = first + offset;
    const row = grid.rows[rowIndex] || [];
    const rowNumber = grid.firstDataRow + rowIndex;
    return `<tr data-grid-row="${rowIndex}">
      <th scope="row">${rowNumber}</th>
      ${grid.columns.map((column, index) => `<td contenteditable="plaintext-only" tabindex="0" data-sheet-cell="${index}" spellcheck="false" aria-label="${rowNumber}. satır, ${escapeHtml(sheetColumnLabel(column))}">${escapeHtml(row[index] ?? "")}</td>`).join("")}
    </tr>`;
  }).join("");
  nodes.sheetsGridPager.classList.toggle("is-hidden", pageCount <= 1);
  nodes.sheetsPreviousPage.disabled = sheetsPage === 0;
  nodes.sheetsNextPage.disabled = sheetsPage + 1 >= pageCount;
  nodes.sheetsPageLabel.textContent = `${sheetsPage + 1} / ${pageCount}`;
  updateSheetsGridCount();
}

function handleSheetsGridEdit(event) {
  const cell = event.target.closest("[data-sheet-cell]");
  const row = cell?.closest("[data-grid-row]");
  if (!cell || !row) return;
  const rowIndex = Number(row.dataset.gridRow);
  const grid = sheetsGrid;
  while (grid.rows.length <= rowIndex) grid.rows.push([]);
  grid.rows[rowIndex][Number(cell.dataset.sheetCell)] = cell.textContent;
  updateSheetsGridCount();
}

function hasSheetsGridData(row) {
  return row.some((value) => String(value ?? "").trim());
}

function updateSheetsGridCount() {
  const count = sheetsGrid.rows.filter(hasSheetsGridData).length;
  nodes.sheetsGridCount.textContent = `${count} satır`;
}

function clearSheetsGrid() {
  sheetsGrid.rows = [];
  sheetsPage = 0;
  renderSheetsRows();
  nodes.sheetsFormStatus.textContent = "";
  nodes.sheetsPasteGrid.focus();
}

function addSheetColumn() {
  const grid = sheetsGrid;
  grid.columns.push({ label: `Yeni sütun ${grid.columns.length + 1}`, field: "" });
  renderSheetsGrid();
  nodes.sheetsGridHeader.querySelector("th:last-child [data-sheet-edit]").focus();
  openSheetColumnEditor(grid.columns.length - 1);
}

function addSheetRow() {
  const grid = sheetsGrid;
  const rowIndex = grid.rows.length;
  grid.rows.push([]);
  sheetsPage = Math.floor(rowIndex / SHEET_PAGE_SIZE);
  renderSheetsRows();
  nodes.sheetsPasteGridBody.querySelector(`[data-grid-row="${rowIndex}"] [data-sheet-cell]`)?.focus();
}

function openSheetColumnEditor(index) {
  const grid = sheetsGrid;
  const column = grid.columns[index];
  if (!column || REQUIRED_SHEET_FIELDS.includes(column.field) || nodes.sheetsColumnDialog.open) return;
  editingSheetColumn = { grid, column, index };
  const { columnLabel, columnField } = nodes.sheetsColumnForm.elements;
  columnLabel.value = column.label;
  columnField.innerHTML = `<option value="">Faturada kullanma</option>${Object.entries(SHEET_FIELDS).map(([field, label]) => {
    const currentIndex = grid.columns.findIndex((item) => item.field === field);
    const locked = REQUIRED_SHEET_FIELDS.includes(field) && currentIndex >= 0
      && grid.rows.some((row) => String(row[currentIndex] ?? '').trim());
    return `<option value="${field}"${locked ? ' disabled' : ''}>${label}</option>`;
  }).join('')}`;
  columnField.value = column.field;
  nodes.sheetsColumnDialog.showModal();
  columnLabel.select();
}

function applySheetColumnEdit(event) {
  event.preventDefault();
  if (!editingSheetColumn) return;
  const { grid, column, index } = editingSheetColumn;
  const { columnLabel, columnField } = nodes.sheetsColumnForm.elements;
  const label = columnLabel.value.trim();
  if (!label) {
    columnLabel.value = '';
    columnLabel.reportValidity();
    return;
  }
  if (columnField.selectedOptions[0]?.disabled) return;
  const target = grid.columns.findIndex((item) => columnField.value && item.field === columnField.value);
  if (!mapSheetGridColumn(grid, index, columnField.value)) return;
  column.label = label;
  if (target >= 0 && target !== index && REQUIRED_SHEET_FIELDS.includes(column.field)) {
    grid.columns[target].label = SHEET_FIELDS[grid.columns[target].field] || `Sütun ${target + 1}`;
  }
  nodes.sheetsColumnDialog.close();
  renderSheetsGrid();
  focusSheetColumn(index);
}

function removeEditedSheetColumn() {
  if (!editingSheetColumn) return;
  const { grid, index } = editingSheetColumn;
  if (!removeSheetGridColumn(grid, index)) return;
  nodes.sheetsColumnDialog.close();
  renderSheetsGrid();
  focusSheetColumn(Math.min(index, grid.columns.length - 1));
}

function moveSheetColumn(from, to) {
  const grid = sheetsGrid;
  if (!grid.columns[from] || !grid.columns[to] || from === to) return;
  moveSheetGridColumn(grid, from, to);
  renderSheetsGrid();
  focusSheetColumn(to);
  nodes.sheetsFormStatus.textContent = `${sheetColumnLabel(grid.columns[to])} sütunu ${to + 1}. sıraya taşındı.`;
}

function focusSheetColumn(index) {
  const handle = nodes.sheetsGridHeader.querySelector(`[data-sheet-column="${index}"] [data-sheet-handle]`);
  (handle || nodes.sheetsAddColumnBtn).focus();
}

const SECTOR_COLUMNS = [
  { code: "adres", field: "address", label: "Adres" },
  { code: "satis_kanali", field: "salesChannel", label: FIELD_LABELS.satis_kanali },
];

function rulesForDraft(draft) {
  return fieldRulesOf(firms.find((firm) => firm.key === draft.issuerKey));
}

function visibleSectorColumns() {
  const rules = parsedDrafts.length ? parsedDrafts.map(rulesForDraft) : (firms.length ? firms : [null]).map(fieldRulesOf);
  return SECTOR_COLUMNS.filter((column) => rules.some((rule) => rule[column.code].shown));
}

function sectorValue(draft, field) {
  if (field === "address") return [draft.district, draft.city].filter(Boolean).join("/");
  if (field === "salesChannel") return draft.salesChannel;
  return "";
}

// Çözümlenen taslakları, uyarıları ve gerekli firma alanlarını önizlemede gösterir.
function renderParsedTable() {
  updateDraftSummary();
  const columns = visibleSectorColumns();
  const head = document.querySelector("#parsedTableHead");
  if (head) {
    head.innerHTML = `<tr>
      <th class="u-tiny"></th>
      <th>#</th>
      <th>Durum</th>
      <th>Tarih</th>
      <th>Firma</th>
      <th>Ad Soyad</th>
      <th>TC/VKN</th>
      ${columns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join("")}
      <th>Mal/Hizmet</th>
      <th>Fatura Notu</th>
      <th class="u-num">Toplam</th>
      <th>İşlem</th>
    </tr>`;
  }
  const colspan = 11 + columns.length;
  const visible = filterDrafts(parsedDrafts, draftFilter);
  const pageCount = Math.max(1, Math.ceil(visible.length / DRAFT_PAGE_SIZE));
  draftPage = Math.min(Math.max(0, draftPage), pageCount - 1);
  nodes.draftPager.classList.toggle("is-hidden", pageCount <= 1);
  nodes.draftPreviousPage.disabled = draftPage === 0;
  nodes.draftNextPage.disabled = draftPage + 1 >= pageCount;
  nodes.draftPageLabel.textContent = `${draftPage + 1} / ${pageCount}`;
  if (!visible.length) {
    nodes.parsedTableBody.innerHTML = `<tr><td colspan="${colspan}" class="u-muted">${parsedDrafts.length ? 'Bu filtrede kayıt yok.' : 'Kayıt yok.'}</td></tr>`;
    return;
  }

  nodes.parsedTableBody.innerHTML = visible
    .slice(draftPage * DRAFT_PAGE_SIZE, (draftPage + 1) * DRAFT_PAGE_SIZE)
    .map((draft) => {
      const rules = rulesForDraft(draft);
      const sectorCells = columns.map((column) => {
        if (!rules[column.code].shown) return `<td class="u-muted">—</td>`;
        return `<td>${editable(sectorValue(draft, column.field), column.field)}</td>`;
      }).join("");
      return `<tr data-id="${escapeHtml(draft.id)}" class="${draft.warnings.length ? 'bulk-review__row-warning' : ''}">
        <td><input type="checkbox" data-select-draft aria-label="${draft.rowNo}. kaydı seç" ${draft.selected ? "checked" : ""} ${draft.duplicate || savingDrafts ? 'disabled' : ''} /></td>
        <td>${escapeHtml(draft.rowNo)}</td>
        <td data-draft-feedback>${draftFeedback(draft)}</td>
        <td>${escapeHtml(formatDate(draft.issueDate))}</td>
        <td><select data-field="issuerKey" aria-label="${draft.rowNo}. kayıt firması">${draftFirmOptions(draft.issuerKey)}</select></td>
        <td>${editable(customerDisplayName(draft), "name")}</td>
        <td>${editable(draft.taxId, "taxId")}</td>
        ${sectorCells}
        <td>${editable(draft.serviceName, "serviceName")}</td>
        <td class="bulk__invoice-note">${escapeHtml(invoiceNote(draft))}</td>
        <td class="u-num">${editable(draft.totalInput ?? formatMoney(draft.total), "total")}</td>
        <td><button type="button" class="btn btn--ghost" data-edit-draft="${escapeHtml(draft.id)}">Düzelt</button></td>
      </tr>`;
    })
    .join("");
}

function editable(value, field) {
  return `<div class="table__edit" contenteditable="plaintext-only" role="textbox" data-field="${field}" spellcheck="false">${escapeHtml(value ?? "")}</div>`;
}

function handleParsedEdit(event) {
  if (savingDrafts) return;
  const target = event.target.closest("[data-field]");
  if (!target) return;
  const row = target.closest("tr");
  const draft = parsedDrafts.find((item) => item.id === row.dataset.id);
  if (!draft) return;

  const value = target.matches('select') ? target.value : target.textContent.trim();
  const field = target.dataset.field;
  let values = { [field === 'name' ? 'customerName' : field]: value };
  if (field === 'address') {
    const [district, city] = value.split('/').map((part) => part.trim());
    values = { district: district || '', city: city || '' };
  }
  Object.assign(draft, applyDraftEdits(draft, values));
  revalidateIndexedDrafts(parsedDrafts, duplicateIndex);
  const draftsById = new Map(parsedDrafts.map((item) => [item.id, item]));
  for (const visibleRow of nodes.parsedTableBody.querySelectorAll('tr[data-id]')) {
    const item = draftsById.get(visibleRow.dataset.id);
    const feedback = visibleRow.querySelector('[data-draft-feedback]');
    const html = draftFeedback(item);
    if (feedback.innerHTML !== html) feedback.innerHTML = html;
    visibleRow.classList.toggle('bulk-review__row-warning', Boolean(item.warnings.length));
    visibleRow.querySelector('[data-select-draft]').disabled = item.duplicate;
  }
  updateDraftSummary();
}

function handleParsedCheck(event) {
  if (!event.target.matches('[data-select-draft]')) {
    if (event.target.matches('select[data-field]')) {
      handleParsedEdit(event);
      renderParsedTable();
    }
    return;
  }
  const row = event.target.closest("tr");
  const draft = parsedDrafts.find((item) => item.id === row?.dataset.id);
  if (draft) draft.selected = event.target.checked;
  updateDraftSummary();
}

function draftFirmOptions(current) {
  return `<option value="">Firma seçin</option>${firms.filter((firm) => firm.id).map((firm) =>
    `<option value="${escapeHtml(firm.key)}" ${firm.key === current ? 'selected' : ''}>${escapeHtml(firm.name)}</option>`).join('')}`;
}

function draftFeedback(draft) {
  const label = draft.duplicate ? 'Mükerrer' : draft.warnings.length ? 'Kontrol' : 'Hazır';
  return `<span class="chip ${draft.warnings.length ? 'chip--warn' : 'chip--ok'}">${label}</span>${draft.warnings.length
    ? `<ul class="bulk-review__warnings">${draft.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>` : ''}`;
}

function updateDraftSummary() {
  const counts = draftSummary(parsedDrafts);
  for (const [key, id] of Object.entries({ total: 'draftTotalCount', ready: 'draftReadyCount', review: 'draftReviewCount', duplicate: 'draftDuplicateCount' })) {
    document.getElementById(id).textContent = counts[key];
  }
  document.querySelector('#draftSelectionStatus').textContent = `${counts.selected} aktarılabilir kayıt seçili${counts.selected > 100 ? ' — en fazla 100 kayıt seçin' : ''}`;
  nodes.saveParsedBtn.disabled = bulkDataState !== 'ready' || savingDrafts || !counts.selected || counts.selected > 100;
  document.querySelector('#selectReadyParsedBtn').disabled = savingDrafts || !counts.ready;
  for (const button of [nodes.parseBulkBtn, nodes.openSheetsBtn, nodes.clearParsedBtn, nodes.selectAllParsedBtn]) button.disabled = savingDrafts;
  nodes.parseBulkBtn.disabled ||= bulkDataState !== 'ready';
  nodes.sheetsImportBtn.disabled = bulkDataState !== 'ready' || savingDrafts;
  const visible = filterDrafts(parsedDrafts, draftFilter).filter((draft) => !draft.duplicate);
  nodes.selectAllParsedBtn.disabled = savingDrafts || !visible.length;
  nodes.selectAllParsedBtn.querySelector('span').textContent = visible.length && visible.every((draft) => draft.selected)
    ? 'Filtredeki seçimi kaldır' : 'Filtredeki kayıtları seç';
}

function openDraftEditor(id) {
  if (savingDrafts) return;
  const draft = parsedDrafts.find((item) => item.id === id);
  if (!draft) return;
  editingDraftId = id;
  const form = nodes.draftEditForm;
  form.reset();
  form.elements.issuerKey.innerHTML = draftFirmOptions(draft.issuerKey);
  const values = { ...draft, note: invoiceNote(draft), customerName: customerDisplayName(draft), total: draft.totalInput ?? formatMoney(draft.total) };
  for (const field of ['issuerKey', 'issueDate', 'customerType', 'customerName', 'taxId', 'total', 'city', 'district', 'note', 'salesChannel', 'serviceName']) {
    form.elements[field].value = values[field] ?? '';
  }
  form.elements.taxIdConfirmed.checked = Boolean(draft.taxIdConfirmed);
  document.querySelector('#draftEditTitle').textContent = `${draft.rowNo}. kaydı düzelt`;
  document.querySelector('#draftEditWarnings').innerHTML = draftFeedback(draft);
  document.querySelector('#draftSourceText').textContent = draft.raw || (draft.sourceRow ? `Tablo kaynak satırı: ${draft.sourceRow}` : 'Kaynak metin yok.');
  applyDraftEditorFields();
  nodes.draftEditDialog.showModal();
}

function applyDraftEditorFields() {
  const rules = rulesForDraft({ issuerKey: nodes.draftEditForm.elements.issuerKey.value });
  nodes.draftEditForm.querySelectorAll('[data-edit-sector]').forEach((node) => {
    node.hidden = !rules[node.dataset.editSector].shown;
    node.querySelectorAll('input').forEach((input) => { input.disabled = node.hidden; });
  });
}

// Taslak düzenleme penceresindeki değişiklikleri uygulayıp durumu yeniden denetler.
function applyDraftEditor(event) {
  event.preventDefault();
  const draft = parsedDrafts.find((item) => item.id === editingDraftId);
  if (!draft || savingDrafts) return;
  const values = Object.fromEntries(new FormData(nodes.draftEditForm));
  values.taxIdConfirmed = nodes.draftEditForm.elements.taxIdConfirmed.checked;
  Object.assign(draft, applyDraftEdits(draft, values));
  revalidateIndexedDrafts(parsedDrafts, duplicateIndex);
  nodes.draftEditDialog.close();
  renderParsedTable();
  toast(draft.warnings.length ? `Kayıt güncellendi; ${draft.warnings.length} uyarı kaldı.` : 'Kayıt düzeltildi ve hazır.');
}

function renderFirmOptions() {
  const current = nodes.bulkDefaultFirm.value;
  const saved = firms.filter((firm) => firm.id);
  nodes.bulkDefaultFirm.innerHTML = `<option value="">Otomatik</option>${saved.map((firm) => `<option value="${escapeHtml(firm.key)}">${escapeHtml(firm.name)}</option>`).join("")}`;
  if (current && saved.some((firm) => firm.key === current)) nodes.bulkDefaultFirm.value = current;
}

// Seçili taslakları fatura kayıtlarına dönüştürür ve toplu kayıt isteğini gönderir.
async function saveSelectedDrafts() {
  if (bulkDataState !== 'ready' || savingDrafts) return;
  setParserFirms(firms);
  revalidateIndexedDrafts(parsedDrafts, duplicateIndex);
  const selected = parsedDrafts.filter((draft) => draft.selected);
  if (!selected.length) {
    toast("Seçili kayıt yok.");
    return;
  }
  const duplicates = selected.filter((draft) => draft.duplicate);
  const candidates = selected.filter((draft) => !draft.duplicate);
  if (candidates.length > 100) {
    toast('Tek seferde en fazla 100 kayıt seçin.');
    return;
  }
  if (!candidates.length) {
    toast(`${duplicates.length} mükerrer kayıt taslaklara aktarılmadı.`);
    return;
  }
  if (candidates.some((draft) => !draft.serviceName?.trim())) {
    toast("Seçili kayıtlar için Hizmet adı alanına bir açıklama yazın.");
    nodes.bulkServiceName.focus();
    return;
  }
  if (candidates.some((draft) => isSheetDraft(draft) && draft.warnings.length)) {
    toast("Seçili Sheets kayıtlarında uyarı var. Kayıtları düzeltin veya Hazırları seç düğmesini kullanın.");
    return;
  }
  const records = candidates.map((draft, index) => buildBulkInvoiceRecord({
    ...draft,
    ...issuerDetailsFromDraft(draft, firms),
  }, invoices, index));
  savingDrafts = true;
  updateDraftSummary();
  nodes.parsedTableBody.inert = true;
  try {
    const payload = await api("/api/faturalar", { method: "POST", body: JSON.stringify({ invoices: records }) });
    const saved = confirmedInvoices(payload, records).map((invoice, index) => withLocalDetails(invoice, records[index]));
    invoices = [...saved, ...invoices];
    duplicateIndex = buildInvoiceDuplicateIndex(invoices);
    const savedIds = new Set(candidates.map((candidate) => candidate.id));
    parsedDrafts = parsedDrafts.filter((draft) => !savedIds.has(draft.id));
    revalidateIndexedDrafts(parsedDrafts, duplicateIndex);
    toast(duplicates.length
      ? `${saved.length} taslak kaydedildi, ${duplicates.length} mükerrer kayıt atlandı.`
      : `${saved.length} fatura taslağı kaydedildi.`);
  } catch (error) {
    toast(error instanceof Error ? error.message : "Faturalar kaydedilemedi.");
  } finally {
    savingDrafts = false;
    nodes.parsedTableBody.inert = false;
    renderParsedTable();
  }
}

function setDraftFilter(filter) {
  draftFilter = filter;
  draftPage = 0;
  $$("[data-draft-filter]").forEach((button) => {
    const active = button.dataset.draftFilter === filter;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function bindBulk() {
  for (const button of $$('[data-bulk-load-error] button')) {
    button.addEventListener('click', () => {
      if (bulkDataState === 'failed') void prepareBulkData();
    });
  }
  nodes.bulkServiceName.addEventListener("change", () => updateServiceName(nodes.bulkServiceName.value));
  nodes.parseBulkBtn.addEventListener("click", () => {
    if (bulkDataState !== 'ready' || savingDrafts) return;
    setParserFirms(firms);
    setDraftFilter("all");
    parsedDrafts = parseBulkText(nodes.bulkInput.value, nodes.bulkDate.value, nodes.bulkDefaultFirm.value, invoices, nodes.bulkSeparator.value);
    updateServiceName(nodes.bulkServiceName.value);
    nodes.draftPreviewTitle.focus();
    toast(`${parsedDrafts.length} kayıt çözümlendi.`);
  });
  nodes.openSheetsBtn.addEventListener("click", openSheetsDialog);
  nodes.sheetsForm.addEventListener("submit", importEditedSheetData);
  nodes.sheetsPasteGrid.addEventListener("paste", handleSheetsGridPaste);
  nodes.sheetsPasteGridBody.addEventListener("input", handleSheetsGridEdit);
  cancelSheetColumnDrag = bindSheetColumnDrag(nodes.sheetsGridHeader, nodes.sheetsPasteGrid, moveSheetColumn);
  nodes.sheetsGridHeader.addEventListener('click', (event) => {
    const edit = event.target.closest('[data-sheet-edit]');
    if (edit) openSheetColumnEditor(Number(edit.closest('[data-sheet-column]').dataset.sheetColumn));
  });
  nodes.sheetsDialog.addEventListener('close', cancelSheetColumnDrag);
  nodes.sheetsColumnDialog.addEventListener('close', () => { if (!nodes.sheetsColumnDialog.open) editingSheetColumn = null; });
  nodes.sheetsColumnForm.addEventListener('submit', applySheetColumnEdit);
  nodes.sheetsRemoveColumnBtn.addEventListener('click', removeEditedSheetColumn);
  nodes.sheetsCancelColumnBtn.addEventListener('click', () => nodes.sheetsColumnDialog.close());
  nodes.sheetsAddColumnBtn.addEventListener("click", addSheetColumn);
  nodes.sheetsAddRowBtn.addEventListener("click", addSheetRow);
  nodes.sheetsGridClearBtn.addEventListener("click", clearSheetsGrid);
  nodes.sheetsPreviousPage.addEventListener("click", () => { sheetsPage -= 1; renderSheetsRows(); });
  nodes.sheetsNextPage.addEventListener("click", () => { sheetsPage += 1; renderSheetsRows(); });
  nodes.draftPreviousPage.addEventListener("click", () => { draftPage -= 1; renderParsedTable(); });
  nodes.draftNextPage.addEventListener("click", () => { draftPage += 1; renderParsedTable(); });
  [nodes.sheetsCloseBtn, nodes.sheetsSecondaryCloseBtn].forEach((button) => {
    button.addEventListener("click", () => nodes.sheetsDialog.close());
  });
  nodes.saveParsedBtn.addEventListener("click", () => { void saveSelectedDrafts(); });
  nodes.loadSampleBtn.addEventListener("click", () => {
    const marker = nodes.bulkSeparator.value.trim();
    nodes.bulkInput.value = marker ? sampleInput.replaceAll("\n\n", `\n${marker}\n`) : sampleInput;
    toast("Örnek kayıtlar yüklendi.");
  });
  nodes.selectAllParsedBtn.addEventListener("click", () => {
    const visible = filterDrafts(parsedDrafts, draftFilter).filter((draft) => !draft.duplicate);
    const select = !visible.every((draft) => draft.selected);
    visible.forEach((draft) => { draft.selected = select; });
    renderParsedTable();
  });
  document.querySelector('#selectReadyParsedBtn').addEventListener('click', () => {
    let selected = 0;
    parsedDrafts.forEach((draft) => { draft.selected = !draft.warnings.length && selected++ < 100; });
    renderParsedTable();
    if (selected > 100) toast('İlk 100 hazır kayıt seçildi. Aktardıktan sonra kalanları seçebilirsiniz.');
  });
  $$('[data-draft-filter]').forEach((button) => button.addEventListener('click', () => {
    setDraftFilter(button.dataset.draftFilter);
    renderParsedTable();
  }));
  nodes.parsedTableBody.addEventListener('click', (event) => {
    const button = event.target.closest('[data-edit-draft]');
    if (button) openDraftEditor(button.dataset.editDraft);
  });
  nodes.draftEditForm.addEventListener('submit', applyDraftEditor);
  nodes.draftEditForm.elements.issuerKey.addEventListener('change', applyDraftEditorFields);
  $$('[data-close-draft-edit]').forEach((button) => button.addEventListener('click', () => nodes.draftEditDialog.close()));
  nodes.clearParsedBtn.addEventListener("click", () => {
    parsedDrafts = [];
    renderParsedTable();
    nodes.saveParsedBtn.disabled = true;
  });
  nodes.parsedTableBody.addEventListener("input", handleParsedEdit);
  nodes.parsedTableBody.addEventListener("change", handleParsedCheck);
}

// Firma ve önceki fatura bilgileri yüklenene kadar çözümleme akışını hazırlar.
async function prepareBulkData() {
  bulkDataState = 'loading';
  const notices = $$('[data-bulk-load-error]');
  for (const notice of notices) notice.hidden = true;
  nodes.sheetsFormStatus.textContent = BULK_LOADING_MESSAGE;
  updateDraftSummary();
  try {
    const data = await loadBulkData();
    firms = data.firms;
    invoices = data.invoices;
    duplicateIndex = buildInvoiceDuplicateIndex(invoices);
    setParserFirms(firms);
    renderFirmOptions();
    bulkDataState = 'ready';
  } catch (error) {
    bulkDataState = 'failed';
    for (const notice of notices) notice.hidden = false;
    toast(error instanceof Error ? error.message : "Toplu kesim verileri yüklenemedi.");
  }
  if (nodes.sheetsFormStatus.textContent === BULK_LOADING_MESSAGE) nodes.sheetsFormStatus.textContent = "";
  renderParsedTable();
  paintIcons();
}

const sessionUser = await requireSession();
if (sessionUser) {
  nodes.bulkDate.value = localDateValue();
  bindBulk();
  renderParsedTable();
  if (new URLSearchParams(location.search).has("sheets")) {
    history.replaceState({}, "", "bulk.html");
    openSheetsDialog();
  }
  await prepareBulkData();
}

// Firma ekranında kayıtları görüntüler, düzenler, otomatik kaydeder ve alan kurallarını değiştirir.
import {
  displayUpper,
  escapeAttr,
  escapeHtml,
  loadFirms,
  paintIcons,
  requireSession,
  scheduleFirmSave,
  firmSaveStatus,
  toast,
  api,
} from "./common.js";
import { FIELD_CODES, FIELD_LABELS, fieldRulesOf } from "./fields.js";

let firms = [];
let openKey = "";
let query = "";
let focusRestore = null;
const closedFieldPanels = new Set();
const savingFieldFirms = new Set();
const CORE_FIELDS = ["Kesen firma", "Fatura tarihi", "Alıcı", "TC/VKN", "Tutar"];
const PILL_LABELS = { ...FIELD_LABELS, adres: "Adres" };
const REQUIRED_FIELD_MESSAGE = "Bu alan resmi faturada zorunludur, kaldırılamaz.";
const REQUIRED_NOTE_MS = 3200;
let requiredNoteTimer = 0;

function clearRequiredNote() {
  window.clearTimeout(requiredNoteTimer);
  requiredNoteTimer = 0;
  document.querySelectorAll(".firms__pill-slot").forEach((slot) => {
    const pill = slot.querySelector(".firms__pill");
    if (pill) slot.replaceWith(pill);
    else slot.remove();
  });
}

function showRequiredFieldNote(pill) {
  clearRequiredNote();
  const slot = document.createElement("span");
  slot.className = "firms__pill-slot";
  pill.replaceWith(slot);
  slot.append(pill);
  const note = document.createElement("p");
  note.className = "firms__pill-note";
  note.setAttribute("role", "status");
  note.textContent = REQUIRED_FIELD_MESSAGE;
  slot.append(note);
  const panel = slot.closest(".firms__fields-panel");
  if (panel && note.getBoundingClientRect().right > panel.getBoundingClientRect().right - 8) {
    note.classList.add("is-end");
  }
  requiredNoteTimer = window.setTimeout(clearRequiredNote, REQUIRED_NOTE_MS);
}

function fieldPill(label, { selected, locked, code }) {
  const classes = ["firms__pill", selected ? "is-on" : "", locked ? "is-locked" : ""].filter(Boolean).join(" ");
  const marker = locked ? ` data-core="1"` : ` data-code="${escapeAttr(code)}"`;
  return `<button class="${classes}" type="button"${marker} aria-pressed="${selected ? "true" : "false"}">${escapeHtml(label)}</button>`;
}

function fieldPanel(firm) {
  const rules = fieldRulesOf(firm);
  const open = !closedFieldPanels.has(firm.key);
  const core = CORE_FIELDS.map((label) => fieldPill(label, { selected: true, locked: true })).join("");
  const sector = FIELD_CODES.map((code) => fieldPill(PILL_LABELS[code], {
    selected: rules[code].shown,
    code,
  })).join("");
  const lock = firm.id ? "" : `<p class="firms__lock">Firma kaydedilince alan ayarı açılır.</p>`;
  return `<div class="firms__fields">
    <button class="btn btn--ghost firms__fields-toggle" type="button" data-action="toggle-fields" aria-expanded="${open ? "true" : "false"}">Fatura alanları</button>
    <div class="firms__fields-panel" ${open ? "" : "hidden"}>
      ${lock}
      <div class="firms__pills">${core}${sector}</div>
    </div>
  </div>`;
}

function fold(value) {
  return String(value || "").toLocaleLowerCase("tr-TR");
}

function firmMatches(firm, raw) {
  const tokens = fold(raw).trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  const fields = [fold(firm.name), fold(firm.title), fold(firm.vkn)];
  return tokens.every((token) => fields.some((field) => field.includes(token)));
}

function clearQuery() {
  query = "";
  const search = document.querySelector("#firmSearch");
  if (search) search.value = "";
}

function firmTargetId() {
  const prefix = "#firma-";
  if (!location.hash.startsWith(prefix)) return "";
  try {
    return decodeURIComponent(location.hash.slice(prefix.length));
  } catch {
    return "";
  }
}

let scrolledFirmId = "";

function revealFirmTarget() {
  const id = firmTargetId();
  if (!id || scrolledFirmId === id) return;
  const node = document.getElementById(`firma-${id}`);
  if (!node) return;
  scrolledFirmId = id;
  node.scrollIntoView({ block: "center" });
}

function applyHashTarget() {
  const id = firmTargetId();
  if (!id) return;
  const firm = firms.find((entry) => String(entry.id) === id);
  if (!firm) return;
  openKey = firm.key;
  if (!firmMatches(firm, query)) clearQuery();
}

function paintSummary(item, firm) {
  const name = item.querySelector(".firms__name");
  const title = item.querySelector(".firms__title");
  const vkn = item.querySelector(".firms__vkn");
  if (name) {
    name.textContent = firm.name || "Yeni firma";
    name.classList.toggle("is-muted", !firm.name);
  }
  if (title) {
    title.textContent = firm.title || "";
    if (firm.title) title.setAttribute("title", firm.title);
    else title.removeAttribute("title");
  }
  if (vkn) vkn.textContent = firm.vkn || "";
  const remove = item.querySelector(".firms__delete");
  if (remove) remove.setAttribute("aria-label", firm.name ? `${firm.name} sil` : "Firmayı sil");
}

function firmForm(firm) {
  return `<div class="firms__form">
    <div class="firms__row">
      <label><span>Kısa Ad</span><input data-field="name" value="${escapeAttr(firm.name)}" /></label>
      <label><span>Resmî Ünvan</span><input data-field="title" value="${escapeAttr(firm.title || "")}" /></label>
      <label><span>VKN</span><input data-field="vkn" inputmode="numeric" maxlength="10" value="${escapeAttr(firm.vkn)}" /></label>
      <label><span>Vergi Dairesi</span><input data-field="taxOffice" value="${escapeAttr(firm.taxOffice)}" /></label>
      <label class="firms__field--address"><span>Adres (Opsiyonel)</span><input data-field="address" value="${escapeAttr(firm.address)}" /></label>
    </div>
    <div class="firms__save-row">
      <p class="firms__save-state" role="status" aria-live="polite">${escapeHtml(firmSaveStatus(firm)?.message || (firm.id ? 'Değişiklikler otomatik kaydedilir.' : 'Firma bilgilerini tamamlayınca otomatik kaydedilir.'))}</p>
      <button type="button" class="btn btn--ghost" data-action="retry-firm-save" hidden>Tekrar dene</button>
    </div>
    ${fieldPanel(firm)}
  </div>`;
}

function firmItem(firm, targetId) {
  const open = firm.key === openKey;
  const marked = firm.id && String(firm.id) === targetId ? " is-target" : "";
  const anchor = firm.id ? ` id="firma-${escapeAttr(firm.id)}"` : "";
  const name = firm.name ? escapeHtml(firm.name) : "Yeni firma";
  const nameClass = firm.name ? "firms__name" : "firms__name is-muted";
  const titleAttr = firm.title ? ` title="${escapeAttr(firm.title)}"` : "";
  const deleteLabel = escapeAttr(firm.name ? `${firm.name} sil` : "Firmayı sil");
  return `<article class="firms__item${open ? " is-open" : ""}${marked}"${anchor} data-key="${escapeAttr(firm.key)}">
    <button class="firms__summary" type="button" data-action="toggle-firm" aria-expanded="${open ? "true" : "false"}">
      <span class="${nameClass}">${name}</span>
      <span class="firms__title"${titleAttr}>${escapeHtml(firm.title || "")}</span>
      <span class="firms__vkn">${escapeHtml(firm.vkn || "")}</span>
    </button>
    ${open ? firmForm(firm) : ""}
    <button class="firms__delete" type="button" data-action="delete-firm" title="Sil" aria-label="${deleteLabel}">
      <i data-lucide="trash-2"></i>
    </button>
  </article>`;
}

function itemByKey(key) {
  return [...document.querySelectorAll("#firmList .firms__item")].find((node) => node.dataset.key === key) || null;
}

function restoreFocus() {
  const pending = focusRestore;
  focusRestore = null;
  if (!pending) return;
  const item = itemByKey(pending.key);
  if (!item) return;
  if (!pending.field) {
    item.querySelector(".firms__summary")?.focus();
    return;
  }
  const input = item.querySelector(`input[data-field="${pending.field}"]`);
  if (!input) return;
  input.focus();
  if (!Number.isInteger(pending.start)) return;
  const end = Number.isInteger(pending.end) ? pending.end : pending.start;
  try {
    input.setSelectionRange(Math.min(pending.start, input.value.length), Math.min(end, input.value.length));
  } catch {
    // Giriş alanı metin seçimini kabul etmezse imleci sonda bırak.
  }
}

function renderFirms() {
  window.clearTimeout(requiredNoteTimer);
  requiredNoteTimer = 0;
  const list = document.querySelector("#firmList");
  const targetId = firmTargetId();
  const visible = firms.filter((firm) => firmMatches(firm, query));
  list.innerHTML = visible.length
    ? visible.map((firm) => firmItem(firm, targetId)).join("")
    : `<p class="firms__empty">${escapeHtml(query.trim() ? "Eşleşen firma yok." : "Kayıtlı firma yok.")}</p>`;
  paintIcons();
  revealFirmTarget();
  restoreFocus();
    firms.forEach((firm) => paintFirmSaveState(firm));
}

function toggleOpen(key) {
  openKey = openKey === key ? "" : key;
  focusRestore = { key };
  renderFirms();
  if (openKey === key) {
    document.querySelector("#firmList .firms__item.is-open")?.scrollIntoView({ block: "nearest" });
  }
}

function addFirm() {
  const firm = {
    key: `taslak-${crypto.randomUUID()}`,
    name: "",
    title: "",
    vkn: "",
    taxOffice: "",
    address: "",
  };
  firms.push(firm);
  openKey = firm.key;
  clearQuery();
  focusRestore = { key: firm.key, field: "name", start: 0, end: 0 };
  renderFirms();
  document.querySelector("#firmList .firms__item.is-open")?.scrollIntoView({ block: "nearest" });
}

function paintPill(node, selected) {
  node.classList.toggle("is-on", selected);
  node.setAttribute("aria-pressed", selected ? "true" : "false");
}

// Değiştirilen alan kurallarını sunucuya gönderir ve kaydetme sonucunu gösterir.
async function saveFieldRules(firm, previous) {
  if (!firm.id) {
    toast("Önce firma bilgilerini kaydedin.");
    return;
  }
  savingFieldFirms.add(firm.id);
  try {
    const result = await api(`/api/firmalar/${firm.id}/alanlar`, {
      method: "PUT",
      body: JSON.stringify({ fields: fieldRulesOf(firm) }),
    });
    firm.fields = result.fields;
  } catch (error) {
    firm.fields = previous;
    renderFirms();
    toast(error instanceof Error ? error.message : "Fatura alanları kaydedilemedi.");
  } finally {
    savingFieldFirms.delete(firm.id);
  }
}

function handleFieldClick(event) {
  const toggle = event.target.closest("[data-action='toggle-fields']");
  if (toggle) {
    const item = toggle.closest(".firms__item");
    const key = item?.dataset.key;
    if (!key) return;
    if (closedFieldPanels.has(key)) closedFieldPanels.delete(key);
    else closedFieldPanels.add(key);
    renderFirms();
    return;
  }

  const pill = event.target.closest(".firms__pill");
  if (!pill) return;
  if (pill.dataset.core) {
    showRequiredFieldNote(pill);
    return;
  }
  const item = pill.closest(".firms__item");
  const firm = firms.find((entry) => entry.key === item?.dataset.key);
  const code = pill.dataset.code;
  if (!firm || !code || !FIELD_CODES.includes(code)) return;
  if (!firm.id) {
    toast("Önce firma bilgilerini kaydedin.");
    return;
  }
  if (savingFieldFirms.has(firm.id)) return;
  const rules = fieldRulesOf(firm);
  const shown = !rules[code].shown;
  rules[code] = { shown, required: shown ? rules[code].required : false };
  const previous = firm.fields;
  firm.fields = rules;
  paintPill(pill, shown);
  void saveFieldRules(firm, previous);
}

function adoptSavedFirm(item, previousKey, saved) {
  if (!previousKey || previousKey === saved.key) return;
  if (openKey === previousKey) openKey = saved.key;
  const wasClosed = closedFieldPanels.has(previousKey);
  closedFieldPanels.delete(previousKey);
  if (wasClosed) closedFieldPanels.add(saved.key);
  if (!item.isConnected) {
    renderFirms();
    return;
  }
  item.dataset.key = saved.key;
  if (saved.id) item.id = `firma-${saved.id}`;
  item.querySelector(".firms__lock")?.remove();
}

function paintFirmSaveState(firm) {
  const item = itemByKey(firm.key);
  if (!item) return;
  const state = firmSaveStatus(firm);
  const busy = ['pending', 'saving'].includes(state?.status);
  const node = item.querySelector('.firms__save-state');
  if (node && state) {
    node.textContent = state.message;
    node.dataset.state = state.status;
  }
  const retry = item.querySelector('[data-action="retry-firm-save"]');
  if (retry) retry.hidden = state?.status !== 'error';
  const remove = item.querySelector('.firms__delete');
  if (remove) {
    remove.disabled = busy;
    remove.title = busy ? 'Kayıt işlemi bitince silebilirsiniz.' : 'Sil';
  }
}

// Art arda yapılan firma düzenlemelerini otomatik kaydetme akışına iletir.
function queueFirmSave(firm) {
  const previousKey = firm.key;
  scheduleFirmSave(firm, (saved) => {
    const item = itemByKey(previousKey) || itemByKey(saved.key);
    if (item) adoptSavedFirm(item, previousKey, saved);
  }, () => paintFirmSaveState(firm));
}

function handleFirmEdit(event) {
  const input = event.target.closest("input[data-field]");
  if (!input) return;
  const item = input.closest(".firms__item");
  const firm = firms.find((entry) => entry.key === item?.dataset.key);
  if (!firm || !item) return;
  const field = input.dataset.field;
  firm[field] = field === "name" || field === "title" ? displayUpper(input.value) : input.value.trim();
  if (field === "vkn") firm.vkn = firm.vkn.replace(/\D/g, "").slice(0, 10);
  paintSummary(item, firm);
  queueFirmSave(firm);
}

async function handleFirmDelete(event) {
  const button = event.target.closest("button[data-action='delete-firm']");
  if (!button) return;
  const key = button.closest(".firms__item")?.dataset.key;
  const firm = firms.find((entry) => entry.key === key);
  if (!firm) return;
  if (['pending', 'saving'].includes(firmSaveStatus(firm)?.status)) return;
  const firmName = firm.name || "bu taslak firma";
  const confirmation = firm.id
    ? `${firmName} firmasını silmek istiyor musunuz?\n\nBağlı faturalar silinmez. Firmaya bağlı fatura varsa silme işlemi engellenir.`
    : `${firmName} kaydını kaldırmak istiyor musunuz?`;
  if (!window.confirm(confirmation)) return;
  if (firm.id) {
    try {
      await api(`/api/firmalar/${firm.id}`, { method: "DELETE" });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Firma silinemedi.");
      return;
    }
  }
  firms = firms.filter((entry) => entry !== firm);
  closedFieldPanels.delete(firm.key);
  if (openKey === firm.key) openKey = "";
  renderFirms();
}

function onListClick(event) {
  const retry = event.target.closest('[data-action="retry-firm-save"]');
  if (retry) {
    const firm = firms.find((item) => item.key === retry.closest('.firms__item')?.dataset.key);
    if (firm) queueFirmSave(firm);
    return;
  }
  if (event.target.closest("[data-action='delete-firm']")) {
    void handleFirmDelete(event);
    return;
  }
  const summary = event.target.closest("[data-action='toggle-firm']");
  if (summary) {
    const key = summary.closest(".firms__item")?.dataset.key;
    if (key) toggleOpen(key);
    return;
  }
  handleFieldClick(event);
}

const user = await requireSession();
if (user) {
  try {
    firms = await loadFirms();
  } catch (error) {
    toast(error instanceof Error ? error.message : "Firmalar yüklenemedi.");
  }
  document.querySelector("#addFirmBtn").addEventListener("click", addFirm);
  document.querySelector("#firmSearch").addEventListener("input", (event) => {
    query = event.target.value;
    renderFirms();
  });
  const list = document.querySelector("#firmList");
  list.addEventListener("input", handleFirmEdit);
  list.addEventListener("click", onListClick);
  applyHashTarget();
  renderFirms();
  window.addEventListener("hashchange", () => {
    scrolledFirmId = "";
    applyHashTarget();
    renderFirms();
  });
}

import { api, escapeHtml, formatMoney, loadFirms, localDateValue, requireSession } from "./common.js";

const startInput = document.querySelector("#statsStart");
const endInput = document.querySelector("#statsEnd");
const firmSelect = document.querySelector("#statsFirm");
const statusSelect = document.querySelector("#statsStatus");
const filters = document.querySelector("#statsFilters");
const STATUS_ORDER = ["hazir", "gib_kontrol", "gib_test_taslagi", "gib_taslagi", "resmi_kesildi", "kontrol"];

const chartPanel = document.querySelector("#statsSinglePanel");
const cornerSelect = document.querySelector("#statsCornerSelect");
const chartHeader = document.querySelector("#statsChartHeader");
const chartTitle = document.querySelector("#statsChartTitle");
const selectedLine = document.querySelector("#statsSelected");
const prevButton = document.querySelector("#statsPrev");
const nextButton = document.querySelector("#statsNext");
let requestId = 0;
let activeStatus = "";
let currentGroups = [];
let firmsLoaded = false;
let firmLoadPromise = null;

function setStatisticsState(state, message = '') {
  const notice = document.querySelector('#statsRequestState');
  notice.hidden = state === 'ready';
  notice.className = state === 'error' ? 'notice notice--error' : 'notice';
  notice.setAttribute('aria-busy', String(state === 'loading'));
  document.querySelector('#statsRequestMessage').textContent = message;
  document.querySelector('#statsRetryBtn').hidden = state !== 'error';
  if (state !== 'ready') {
    chartPanel.hidden = true;
    currentGroups = [];
    document.querySelector('#statsCount').textContent = '—';
    document.querySelector('#statsAmount').textContent = '—';
  }
}

function chartMarkup(points, barMax) {
  const maxAmount = Math.max(...points.map((point) => point.amount), 0);
  const maxCount = Math.max(...points.map((point) => point.count), 0);
  const useAmount = maxAmount > 0;
  const max = useAmount ? maxAmount : maxCount;
  return points.map((point) => {
    const value = useAmount ? point.amount : point.count;
    const height = max ? Math.max(8, Math.round((value / max) * barMax)) : 8;
    return `<div class="stats__col">
      <strong>${escapeHtml(String(point.count))} adet</strong>
      <i class="stats__bar" style="height:${height}px" title="${escapeHtml(formatMoney(point.amount))} TL"></i>
      <span>${escapeHtml(point.label)}<br />${escapeHtml(formatMoney(point.amount))} TL</span>
    </div>`;
  }).join("");
}

function renderChart(points, emptyText) {
  const chart = document.querySelector("#statsChart");
  const empty = document.querySelector("#statsEmpty");
  if (!points.length) {
    chart.innerHTML = "";
    empty.textContent = emptyText;
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  chart.innerHTML = chartMarkup(points, 150);
}

function orderedGroups(groups) {
  return [...groups].sort((left, right) => {
    const leftIndex = STATUS_ORDER.indexOf(left.status);
    const rightIndex = STATUS_ORDER.indexOf(right.status);
    return (leftIndex < 0 ? STATUS_ORDER.length : leftIndex) - (rightIndex < 0 ? STATUS_ORDER.length : rightIndex);
  });
}

function setBrowse(enabled) {
  const showList = enabled && currentGroups.length > 0;
  const showArrows = enabled && currentGroups.length > 1;
  chartHeader.classList.toggle("is-browse", showList);
  cornerSelect.hidden = !showList;
  prevButton.hidden = !showArrows;
  nextButton.hidden = !showArrows;
}

function showGroup(code) {
  const group = currentGroups.find((item) => item.status === code) || currentGroups[0];
  if (!group) {
    activeStatus = "";
    chartTitle.textContent = "";
    selectedLine.hidden = true;
    selectedLine.textContent = "";
    renderChart([], "Bu süzgeçte fatura yok.");
    return;
  }
  activeStatus = group.status;
  if (cornerSelect.value !== activeStatus) cornerSelect.value = activeStatus;
  chartTitle.textContent = group.label || "";
  selectedLine.hidden = false;
  selectedLine.innerHTML = `<strong>${escapeHtml(group.label || "")}</strong> · <strong>${escapeHtml(String(group.totalCount || 0))}</strong> adet · <strong>${escapeHtml(formatMoney(group.totalAmount || 0))} TL</strong>`;
  renderChart(group.points || [], "Bu durumda fatura yok.");
}

function stepGroup(direction) {
  if (currentGroups.length < 2) return;
  let index = currentGroups.findIndex((item) => item.status === activeStatus);
  if (index < 0) index = 0;
  else index = (index + direction + currentGroups.length) % currentGroups.length;
  showGroup(currentGroups[index].status);
}

function renderStatistics(payload) {
  document.querySelector("#statsCount").textContent = String(payload.totalCount || 0);
  document.querySelector("#statsAmount").textContent = `${formatMoney(payload.totalAmount || 0)} TL`;
  chartPanel.hidden = false;
  if (payload.status === "tumu") {
    currentGroups = orderedGroups(Array.isArray(payload.groups) ? payload.groups : []);
    cornerSelect.innerHTML = currentGroups.map((group) => `<option value="${escapeHtml(group.status)}">${escapeHtml(group.label || "")}</option>`).join("");
    setBrowse(true);
    const code = currentGroups.some((group) => group.status === activeStatus) ? activeStatus : (currentGroups[0]?.status || "");
    showGroup(code);
    return;
  }
  currentGroups = [];
  cornerSelect.innerHTML = "";
  setBrowse(false);
  chartTitle.textContent = statusSelect.selectedOptions[0]?.textContent.trim() || "Dağılım";
  selectedLine.hidden = true;
  selectedLine.textContent = "";
  renderChart(payload.points || [], "Bu süzgeçte fatura yok.");
}

async function loadStatistics() {
  const current = ++requestId;
  setStatisticsState('loading', 'İstatistikler yükleniyor…');
  if (startInput.value && endInput.value && startInput.value > endInput.value) {
    setStatisticsState('error', 'Başlangıç tarihi bitiş tarihinden sonra olamaz. Tarihleri düzeltin.');
    return;
  }
  const params = new URLSearchParams();
  if (startInput.value) params.set("baslangic", startInput.value);
  if (endInput.value) params.set("bitis", endInput.value);
  if (firmSelect.value) params.set("firmaId", firmSelect.value);
  if (statusSelect.value) params.set("durum", statusSelect.value);
  try {
    if (!firmsLoaded) {
      firmLoadPromise ||= loadFirms().finally(() => { firmLoadPromise = null; });
      const firms = await firmLoadPromise;
      if (current !== requestId) return;
      const selected = firmSelect.value;
      firmSelect.innerHTML = `<option value="">Tüm firmalar</option>${firms.filter((firm) => firm.id).map((firm) => `<option value="${escapeHtml(firm.id)}">${escapeHtml(firm.name)}</option>`).join('')}`;
      firmSelect.value = selected;
      firmsLoaded = true;
    }
    const payload = await api(`/api/istatistik?${params.toString()}`);
    if (current !== requestId) return;
    renderStatistics(payload);
    setStatisticsState('ready');
  } catch (error) {
    if (current !== requestId) return;
    setStatisticsState('error', error instanceof Error ? error.message : 'İstatistikler yüklenemedi. Tekrar deneyin.');
  }
}

function monthStart(today = localDateValue()) {
  return `${today.slice(0, 8)}01`;
}

filters.addEventListener("submit", (event) => event.preventDefault());
prevButton.addEventListener("click", () => stepGroup(-1));
nextButton.addEventListener("click", () => stepGroup(1));
cornerSelect.addEventListener("change", () => {
  showGroup(cornerSelect.value);
});

let reloadTimer = 0;
const queueReload = () => {
  clearTimeout(reloadTimer);
  requestId += 1;
  setStatisticsState('loading', 'İstatistikler yükleniyor…');
  reloadTimer = setTimeout(() => {
    void loadStatistics();
  }, 250);
};
filters.addEventListener("change", queueReload);
filters.addEventListener("input", queueReload);
document.querySelector('#statsRetryBtn').addEventListener('click', () => {
  clearTimeout(reloadTimer);
  void loadStatistics();
});

const user = await requireSession();
if (user) {
  startInput.value = monthStart();
  endInput.value = localDateValue();
  await loadStatistics();
}

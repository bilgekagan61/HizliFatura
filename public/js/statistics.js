// Firma bazlı istatistikleri sunucudan alır ve grafiklere dönüştürür.
import { api, escapeHtml, formatMoney, loadFirms, requireSession } from "./common.js";
import { statisticsDateError, statisticsToday } from "./statistics-dates.js";

const filters = document.querySelector("#statsFilters");
const startInput = document.querySelector("#statsStart");
const endInput = document.querySelector("#statsEnd");
const firmSelect = document.querySelector("#statsFirm");
const chartPanel = document.querySelector("#statsCharts");
const chartGrid = document.querySelector("#statsFirmCharts");
const empty = document.querySelector("#statsEmpty");
const count = document.querySelector("#statsCount");
const amount = document.querySelector("#statsAmount");
const notice = document.querySelector("#statsRequestState");
const retry = document.querySelector("#statsRetryBtn");
const numberFormat = new Intl.NumberFormat("tr-TR");
const shareFormat = new Intl.NumberFormat("tr-TR", { style: "percent", maximumFractionDigits: 2 });

const statuses = [
  { code: "kontrol", label: "Kontrol bekliyor", color: "var(--stats-review)" },
  { code: "hazir", label: "Hazır", color: "var(--stats-ready)" },
  { code: "gib_taslagi", label: "GİB taslağı", color: "var(--stats-portal)" },
  { code: "resmi_kesildi", label: "Resmi kesildi", color: "var(--stats-issued)" },
];

let requestId = 0;
let firmsLoaded = false;
let firmLoadPromise;
let reloadTimer;

function setStatisticsState(state, message = "") {
  const ready = state === "ready";
  notice.hidden = ready;
  notice.className = state === "error" ? "notice notice--error" : "notice";
  notice.setAttribute("aria-busy", String(state === "loading"));
  document.querySelector("#statsRequestMessage").textContent = message;
  retry.hidden = state !== "error";
  chartPanel.hidden = !ready;
  if (!ready) {
    count.textContent = "—";
    amount.textContent = "—";
  }
}

// Bir firmanın fatura durum dağılımını daire grafiği için hazırlar.
function firmChart(firm) {
  const byStatus = new Map(firm.statuses.map((status) => [status.code, status]));
  const segments = statuses.flatMap((status) => {
    const value = byStatus.get(status.code);
    return value?.count > 0 ? [{ ...status, ...value }] : [];
  });
  let cumulative = 0;
  const stops = segments.map((segment, index) => {
    const start = cumulative / firm.totalCount * 100;
    cumulative += segment.count;
    const end = index === segments.length - 1 ? 100 : cumulative / firm.totalCount * 100;
    return `${segment.color} ${start}% ${end}%`;
  });
  const rows = segments.map((segment) => {
    const ratio = segment.count / firm.totalCount;
    const share = ratio < 0.0001 ? "<%0,01" : shareFormat.format(ratio);
    return `<li class="stats__legend-row">
      <span class="stats__swatch" style="--stats-swatch:${segment.color}" aria-hidden="true"></span>
      <span class="stats__legend-label"><strong>${segment.label}</strong><span>${formatMoney(segment.amount)} TL</span></span>
      <span class="stats__legend-value"><strong>${numberFormat.format(segment.count)} adet</strong><span>${escapeHtml(share)}</span></span>
    </li>`;
  }).join("");

  return `<article class="panel stats__firm">
    <header class="stats__firm-head"><h3>${escapeHtml(firm.name)}</h3><strong>${formatMoney(firm.totalAmount)} TL</strong></header>
    <div class="stats__donut" style="--stats-distribution:conic-gradient(${stops.join(",")})">
      <div class="stats__donut-center"><strong>${numberFormat.format(firm.totalCount)}</strong><span>fatura</span></div>
    </div>
    <ul class="stats__legend" aria-label="Fatura durumları">${rows}</ul>
  </article>`;
}

function renderStatistics(payload) {
  count.textContent = numberFormat.format(payload.totalCount);
  amount.textContent = `${formatMoney(payload.totalAmount)} TL`;
  empty.hidden = payload.firms.length > 0;
  chartGrid.innerHTML = payload.firms.map(firmChart).join("");
  setStatisticsState("ready");
}

// Seçilen tarih ve firma filtrelerine uygun istatistikleri sunucudan alır.
async function loadStatistics() {
  const current = ++requestId;
  setStatisticsState("loading", "İstatistikler yükleniyor…");
  endInput.max = statisticsToday();
  const errorMessage = startInput.validity.badInput || endInput.validity.badInput
    ? "Geçerli bir tarih girin."
    : statisticsDateError(startInput.value, endInput.value, endInput.max);
  if (errorMessage) {
    setStatisticsState("error", errorMessage);
    retry.hidden = true;
    return;
  }
  const params = new URLSearchParams({ gorunum: "firma" });
  for (const input of [startInput, endInput, firmSelect]) {
    if (input.value) params.set(input.name, input.value);
  }

  try {
    if (!firmsLoaded) firmLoadPromise ||= loadFirms().finally(() => { firmLoadPromise = null; });
    const [payload, firms] = await Promise.all([api(`/api/istatistik?${params}`), firmsLoaded ? null : firmLoadPromise]);
    if (current !== requestId) return;
    if (firms) {
      const selected = firmSelect.value;
      firmSelect.innerHTML = `<option value="">Tüm firmalar</option>${firms.filter((firm) => firm.id).map((firm) =>
        `<option value="${escapeHtml(firm.id)}">${escapeHtml(firm.name)}</option>`).join("")}`;
      firmSelect.value = selected;
      firmsLoaded = true;
    }
    renderStatistics(payload);
  } catch (error) {
    if (current !== requestId) return;
    setStatisticsState("error", error instanceof Error ? error.message : "İstatistikler yüklenemedi.");
  }
}

function queueReload() {
  clearTimeout(reloadTimer);
  requestId += 1;
  setStatisticsState("loading", "İstatistikler yükleniyor…");
  reloadTimer = setTimeout(loadStatistics, 250);
}

filters.addEventListener("submit", (event) => event.preventDefault());
filters.addEventListener("change", queueReload);
endInput.addEventListener("focus", () => { endInput.max = statisticsToday(); });
retry.addEventListener("click", () => {
  clearTimeout(reloadTimer);
  void loadStatistics();
});

const user = await requireSession();
if (user) {
  const today = statisticsToday();
  startInput.value = `${today.slice(0, 8)}01`;
  endInput.value = today;
  await loadStatistics();
}

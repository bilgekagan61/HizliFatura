import {
  ADMIN_DESTINATIONS,
  api,
  customerDisplayName,
  escapeHtml,
  formatCurrency,
  loadFirms,
  paintIcons,
  requireSession,
  toast,
} from "./common.js";

function firmName(firms, key) {
  return firms.find((firm) => firm.key === key)?.name || key || "";
}

function renderDashboard(user, firms, invoices) {
  const readyCount = invoices.filter((invoice) => invoice.status === "Hazır").length;
  document.querySelector("#dashboardUserName").textContent = (user.name || "Kullanıcı").split(" ")[0];
  document.querySelector("#dashboardDateLabel").textContent = new Intl.DateTimeFormat("tr-TR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date());
  document.querySelector("#homeReadyCount").textContent = readyCount;

  const body = document.querySelector("#dashboardInvoiceBody");
  const recent = [...invoices]
    .sort((a, b) => String(b.createdAt || b.issueDate || b.localNo || "").localeCompare(String(a.createdAt || a.issueDate || a.localNo || "")))
    .slice(0, 4);
  if (!recent.length) {
    body.innerHTML = `<tr class="home__empty"><td colspan="4">Henüz fatura kaydı bulunmuyor.</td></tr>`;
    return;
  }
  body.innerHTML = recent.map((invoice) => {
    const status = invoice.status || "Kontrol";
    const chipClass = status === "Hazır" || status.includes("Taslağı") ? "chip--ok" : status === "Kontrol" ? "chip--warn" : "";
    return `<tr>
      <td><strong>${escapeHtml(invoice.officialNo || invoice.localNo || "-")}</strong></td>
      <td><span class="home__customer">${escapeHtml(customerDisplayName(invoice) || "-")}</span><small class="home__issuer">${escapeHtml(firmName(firms, invoice.issuerKey) || "-")}</small></td>
      <td><span class="chip ${chipClass}">${escapeHtml(status)}</span></td>
      <td class="u-num">${formatCurrency(invoice.total, invoice.portalDetails?.currency)}</td>
    </tr>`;
  }).join("");
}

function initAdminHome() {
  document.querySelector("#adminHome").hidden = false;
  const links = document.querySelector("#adminHomeLinks");
  links.innerHTML = ADMIN_DESTINATIONS.map(({ hash, label, detail, icon, count }) => `
    <a class="home__management-card" href="account.html${hash}">
      <span class="home__action-icon"><i data-lucide="${icon}" aria-hidden="true"></i></span>
      <strong>${label}</strong>
      <span>${count ? `<b data-admin-count="${count}">…</b> ` : ""}${detail}</span>
    </a>
  `).join("");
  const status = document.querySelector("#adminHomeStatus");
  const counters = links.querySelectorAll("[data-admin-count]");
  const number = new Intl.NumberFormat("tr-TR");
  async function refreshOverview() {
    try {
      const overview = await api("/api/yonetim/ozet");
      counters.forEach((node) => { node.textContent = number.format(overview[node.dataset.adminCount]); });
      status.textContent = "";
    } catch (error) {
      status.textContent = error.message;
    }
  }
  void refreshOverview();
  window.addEventListener("hizlifatura:notification-received", () => { void refreshOverview(); });
  window.addEventListener("pageshow", (event) => { if (event.persisted) void refreshOverview(); });
  paintIcons();
}

async function initCustomerHome(user) {
  document.querySelector("#customerHome").hidden = false;
  const creditBalance = document.querySelector("#homeCreditBalance");
  let loadingBalance = false;
  async function refreshBalance() {
    if (loadingBalance) return;
    loadingBalance = true;
    try {
      const { balance } = await api("/api/kontor");
      creditBalance.textContent = new Intl.NumberFormat("tr-TR").format(balance);
      creditBalance.parentElement.classList.toggle("home__credits--negative", balance < 0);
    } catch {
      creditBalance.textContent = "Alınamadı";
      creditBalance.parentElement.classList.remove("home__credits--negative");
    } finally {
      loadingBalance = false;
    }
  }
  void refreshBalance();
  window.addEventListener("pageshow", (event) => { if (event.persisted) void refreshBalance(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void refreshBalance();
  });
  try {
    const [firms, invoicePayload] = await Promise.all([
      loadFirms(),
      api("/api/faturalar"),
    ]);
    renderDashboard(user, firms, invoicePayload.invoices || []);
  } catch (error) {
    document.querySelector("#homeReadyCount").textContent = "Alınamadı";
    toast(error instanceof Error ? error.message : "Ana sayfa verileri yüklenemedi.");
  }
  paintIcons();
}

const user = await requireSession();
if (user?.roleCode === "sistem_yoneticisi") initAdminHome();
else if (user) await initCustomerHome(user);

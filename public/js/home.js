// Kullanıcı ve sistem yöneticisinin farklı ana sayfa içeriklerini oluşturur.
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

// Normal kullanıcının firma ve son fatura bilgilerini ana sayfada gösterir.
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

// Sistem yöneticisinin işlem kartlarını ve yönetim özetini hazırlar.
function initAdminHome() {
  document.querySelector("#adminHome").hidden = false;
  document.querySelector("#adminHomeDate").textContent = new Intl.DateTimeFormat("tr-TR", {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Istanbul",
  }).format(new Date());
  const links = document.querySelector("#adminHomeLinks");
  links.innerHTML = ADMIN_DESTINATIONS.map(({ hash, label, detail, icon, count }) => `
    <a class="home__management-card" href="account.html${hash}">
      <span class="home__management-top"><span class="home__action-icon"><i data-lucide="${icon}" aria-hidden="true"></i></span><i data-lucide="chevron-right" aria-hidden="true"></i></span>
      <strong>${label}</strong>
      ${count ? `<b class="home__management-value" data-admin-count="${count}">…</b>` : '<b class="home__management-value home__management-value--system" id="adminSystemStatus">…</b>'}
      <span>${detail}</span>
    </a>
  `).join("");
  const status = document.querySelector("#adminHomeStatus");
  const counters = links.querySelectorAll("[data-admin-count]");
  const number = new Intl.NumberFormat("tr-TR");
  const dateTime = new Intl.DateTimeFormat("tr-TR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Istanbul" });
  const creditList = document.querySelector("#adminCreditActivity");
  const supportList = document.querySelector("#adminSupportActivity");
  const userList = document.querySelector("#adminUserActivity");
  const empty = (message) => `<li class="home__activity-empty">${escapeHtml(message)}</li>`;
  let refreshing = false;

  function renderCreditActivity(entries) {
    const labels = { yukleme: "Onaylandı", red: "Reddedildi" };
    const styles = { yukleme: "chip--ok", red: "chip--danger" };
    creditList.innerHTML = entries.map((entry) => `<li class="home__activity-row">
      <div class="home__activity-text"><strong>${escapeHtml(entry.name)}</strong><small>${dateTime.format(new Date(entry.createdAt))}${entry.type === "red" ? ` · ${number.format(entry.requestedQuantity)} kontör talebi` : ""}</small></div>
      <span class="chip ${styles[entry.type] || ""}">${labels[entry.type] || "İşlem"}</span>
      <strong class="home__activity-amount ${entry.amount > 0 ? "home__activity-amount--positive" : ""}">${entry.amount > 0 ? `+${number.format(entry.amount)}` : "—"}</strong>
    </li>`).join("") || empty("Henüz sonuçlanan paket talebi yok.");
  }

  function renderSupportActivity(tickets) {
    supportList.innerHTML = tickets.slice(0, 3).map((ticket) => `<li><a class="home__activity-row home__activity-link" href="account.html?talep=${encodeURIComponent(ticket.id)}#destek-talepleri">
      <div class="home__activity-text"><strong>${escapeHtml(ticket.subject)}</strong><small>${escapeHtml(ticket.requesterName || ticket.requesterEmail || "Kullanıcı")}</small></div>
      <span class="chip ${ticket.answeredAt ? "chip--ok" : "chip--warn"}">${ticket.answeredAt ? "Yanıtlandı" : "Açık"}</span>
    </a></li>`).join("") || empty("Henüz destek talebi yok.");
  }

  function renderUserActivity(users) {
    const members = users.filter((account) => account.roleCode === "firma_yoneticisi");
    links.querySelector('[data-admin-count="users"]').textContent = number.format(members.length);
    userList.innerHTML = members.slice(-3).reverse().map((account) => `<li class="home__activity-row">
      <span class="home__action-icon"><i data-lucide="user" aria-hidden="true"></i></span>
      <div class="home__activity-text"><strong>${escapeHtml(account.name)}</strong><small>${escapeHtml(account.email || "")}</small></div>
    </li>`).join("") || empty("Henüz kayıtlı kullanıcı yok.");
    paintIcons();
  }

  async function refreshOverview() {
    if (refreshing) return;
    refreshing = true;
    const overview = api("/api/yonetim/ozet").then((data) => {
      counters.forEach((node) => {
        if (node.dataset.adminCount !== "users") node.textContent = number.format(data[node.dataset.adminCount]);
      });
      document.querySelector("#adminSystemStatus").textContent = "Çalışıyor";
      status.textContent = "";
    }).catch((error) => {
      counters.forEach((node) => { if (node.dataset.adminCount !== "users") node.textContent = "—"; });
      document.querySelector("#adminSystemStatus").textContent = "Kontrol gerekli";
      status.textContent = error.message;
    });
    const credits = api("/api/kontor/gecmis?tur=paket&limit=3").then(({ entries }) => renderCreditActivity(entries))
      .catch(() => { creditList.innerHTML = empty("Paket işlemleri alınamadı."); });
    const support = api("/api/destek-talepleri").then(({ tickets }) => renderSupportActivity(tickets))
      .catch(() => { supportList.innerHTML = empty("Destek talepleri alınamadı."); });
    const users = api("/api/kullanicilar").then(({ users }) => renderUserActivity(users)).catch(() => {
      links.querySelector('[data-admin-count="users"]').textContent = "—";
      userList.innerHTML = empty("Kullanıcılar alınamadı.");
    });
    await Promise.all([overview, credits, support, users]);
    refreshing = false;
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

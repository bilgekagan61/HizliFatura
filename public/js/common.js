// Sayfalarda ortak kullanılan API, oturum, bildirim, arama ve fatura yardımcılarını içerir.
export { csvEscape } from './csv.js';
import { createAutosave } from './autosave.js';
import { createNotificationPopups } from './notification-popups.js';

export const DEFAULT_TAX_ID = "11111111111";
export const DEFAULT_DISTRICT = "MERKEZ";
export const DEFAULT_VAT_RATE = 20;

export const ADMIN_DESTINATIONS = [
  { hash: '#destek-talepleri', label: 'Destek Talepleri', navLabel: 'Destek', icon: 'life-buoy', count: 'support', detail: 'Açık talep' },
  { hash: '#kontor-talepleri', label: 'Kontör Talepleri', navLabel: 'Kontör', icon: 'wallet', count: 'credits', detail: 'Onay bekliyor' },
  { hash: '#basvurular', label: 'Başvurular ve Davetler', navLabel: 'Başvurular', icon: 'user-plus', count: 'applications', detail: 'İşlem bekliyor' },
  { hash: '#kullanicilar', label: 'Kullanıcı Yönetimi', navLabel: 'Kullanıcılar', icon: 'users', count: 'users', detail: 'Kayıtlı kullanıcı' },
  { hash: '#sistem-ayarlari', label: 'Sistem Ayarları', navLabel: 'Sistem', icon: 'settings', detail: 'Sunucu ve bağlantı durumu' },
];

const customerPages = new Set(["bulk.html", "manual.html", "archive.html", "firms.html", "statistics.html", "help.html"]);
const firmAutosave = createAutosave(persistFirm);

function validResponse(route, method, payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !Object.keys(payload).length) return false;
  if (route === "/api/oturum" && (method === "GET" || method === "POST")) {
    if (method === "GET" && payload.user === null) return true;
    return Boolean(payload.user?.id);
  }
  if (method === "GET") {
    if (route === "/api/firmalar") return Array.isArray(payload.firms);
    if (route === "/api/faturalar" || route === "/api/faturalar/toplu-kontrol") return Array.isArray(payload.invoices);
    const invoice = route.match(/^\/api\/faturalar\/(\d+)$/);
    if (invoice) return String(payload.invoice?.id) === invoice[1];
  }
  if (method === "DELETE" && /^\/api\/(firmalar|faturalar|kullanicilar)\/\d+$/.test(route)) {
    return payload.ok === true;
  }
  if (method === "PUT" && /^\/api\/kullanicilar\/\d+\/parola$/.test(route)) {
    return payload.ok === true;
  }
  return true;
}

// Ortak Fetch isteğini gönderir, HTTP ve JSON yanıtını doğrular.
export async function api(path, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  const route = path.split("?")[0];
  const invoiceWrite = method !== "GET" && /^\/api\/faturalar(?:\/\d+)?$/.test(route);
  const unconfirmed = "İşlem doğrulanamadı. Tekrar denemeden önce Faturalar ekranını kontrol edin.";
  const response = await fetch(path, {
    ...options,
    headers: {
      Accept: "application/json",
      'X-HF-Request': '1',
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  }).catch(error => {
    if (error.name === "AbortError") throw error;
    throw new Error(invoiceWrite ? unconfirmed : "Sunucuya ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyin.");
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.ok === false) {
    const message = typeof payload?.error === "string" && payload.error.trim();
    throw Object.assign(new Error(message || "İstek tamamlanamadı."), { status: response.status });
  }
  if (!validResponse(route, method, payload)) {
    throw new Error(invoiceWrite ? unconfirmed : "Sunucu yanıtı doğrulanamadı. Lütfen tekrar deneyin.");
  }
  if (method === "POST" && ["/api/faturalar", "/api/yedek", "/api/kontor/talepler"].includes(path)) {
    void refreshNotifications().catch(() => {
      // Bildirim sayısı yenilenemezse tamamlanan işlem yine başarılı kabul edilir.
    });
  }
  return payload;
}

export function paintIcons() {
  if (window.lucide) window.lucide.createIcons();
}

function initials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  const letters = `${parts[0]?.[0] || ""}${parts[1]?.[0] || ""}`;
  return letters.toLocaleUpperCase("tr-TR") || "HF";
}

export function paintUser(user) {
  const displayName = user?.adSoyad || user?.name || user?.username || "Kullanıcı";
  const username = user?.username || displayName;
  const nameNode = document.querySelector("#topnavUserName");
  const avatar = document.querySelector("#topnavAvatar");
  if (nameNode) nameNode.textContent = username;
  if (avatar) avatar.textContent = initials(displayName);
  const accountLink = document.querySelector(".topnav__account");
  if (accountLink) accountLink.setAttribute("aria-label", `${username}, Hesabım`);
}

let logoutBound = false;

function bindLogout() {
  if (logoutBound) return;
  logoutBound = true;
  document.querySelectorAll("[data-logout]").forEach((node) => {
    node.addEventListener("click", (event) => {
      event.preventDefault();
      void logout();
    });
  });
}

export async function logout() {
  const result = await api("/api/oturum", { method: "DELETE" }).catch(() => null);
  if (result?.ok !== true) {
    toast("Çıkış doğrulanamadı. Oturumunuz hâlâ açık olabilir. Lütfen tekrar deneyin.");
    return;
  }
  location.replace("login.html");
}

function showSessionError() {
  const main = document.querySelector("#appMain");
  const notice = document.createElement("div");
  notice.className = "notice notice--error";
  notice.setAttribute("role", "alert");
  notice.textContent = "Oturum kontrol edilemedi. Bağlantınızı kontrol edip tekrar deneyin.";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "Tekrar dene";
  retry.addEventListener("click", () => location.reload());
  notice.append(retry);
  main.replaceChildren(notice);
  retry.focus();
}

// Oturum durumunu kontrol eder, gerektiğinde kullanıcıyı giriş ekranına yönlendirir.
export async function requireSession() {
  let payload;
  try {
    payload = await api("/api/oturum");
  } catch (error) {
    if (error.status === 401) location.replace("login.html");
    else showSessionError();
    return null;
  }
  if (payload.user === null) {
    location.replace("login.html");
    return null;
  }
  const page = location.pathname.split('/').at(-1);
  const isAdmin = payload.user.roleCode === "sistem_yoneticisi";
  if (isAdmin && customerPages.has(page)) {
    location.replace("home.html");
    return null;
  }
  if (isAdmin) renderAdminNavigation();
  paintUser(payload.user);
  bindLogout();
  paintIcons();
  if (!isAdmin) void fillStatusStrip();
  showNotificationPopups = createNotificationPopups(payload.user.id, async (notification) => {
    try {
      await markNotificationRead(notification.id);
      if (notification.baglanti) {
        const destination = new URL(notification.baglanti, location.href);
        if (destination.origin === location.origin) location.assign(destination.href);
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Bildirim açılamadı.');
      throw error;
    }
  });
  void refreshNotifications().catch(() => {
    // Bildirimler yüklenemese de sayfa kullanılabilir durumda kalır.
  });
  startNotificationRefresh();
  const requestedStep = new URLSearchParams(location.search).get('rehber');
  if (!isAdmin && (requestedStep || (payload.user.onboardingPending && page === 'home.html'))) {
    void import('./onboarding.js')
      .then(({ startOnboarding }) => startOnboarding({ user: payload.user, page, requestedStep, api, toast }))
      .catch(() => toast('Başlangıç turu açılmadı. Yardım ekranından yeniden deneyebilirsiniz.'));
  }
  return payload.user;
}

// Sistem yöneticisi için yönetim işlevlerine ait ayrı navigasyon oluşturur.
function renderAdminNavigation() {
  const topnav = document.querySelector(".topnav");
  topnav?.classList.add("topnav--admin");
  const nav = topnav?.querySelector(".topnav__pages");
  if (nav) {
    const pages = [{ href: "home.html", label: "Ana Sayfa" },
      ...ADMIN_DESTINATIONS.map(({ hash, navLabel }) => ({ href: `account.html${hash}`, label: navLabel }))];
    nav.innerHTML = pages.map(({ href, label }) => `<a class="topnav__page topnav__page--shortcut" href="${href}">${label}</a>`).join("");
  }
  document.querySelector(".topnav__search")?.remove();
  document.querySelector(".topnav__tools > a[href='help.html']")?.remove();
  const tools = topnav?.querySelector(".topnav__tools");
  const account = tools?.querySelector(".topnav__account");
  if (account) tools.append(account);
  document.querySelectorAll(".footer__links a").forEach((link) => {
    if (customerPages.has(link.getAttribute("href"))) link.remove();
  });
  syncAdminNavigation();
}

export function syncAdminNavigation() {
  const path = location.pathname.split('/').at(-1) + location.hash;
  document.querySelectorAll(".topnav__pages a").forEach((link) => {
    const active = link.getAttribute("href") === path;
    link.classList.toggle("is-active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
}

export async function redirectIfSignedIn() {
  try {
    const payload = await api("/api/oturum");
    if (payload.user) location.replace("home.html");
  } catch {
    // Oturum isteği okunamazsa giriş formu kullanılabilir kalır.
  }
}

export function toast(message, { duration = 0 } = {}) {
  const node = document.querySelector("#toast");
  if (!node) return;
  const text = document.createElement('span');
  text.className = 'toast__message';
  text.textContent = message;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast__close';
  close.textContent = 'Kapat';
  close.setAttribute('aria-label', 'Bildirimi kapat');
  close.addEventListener('click', () => { clearTimeout(toast.timer); node.classList.remove('is-visible'); });
  node.replaceChildren(text, close);
  node.classList.add("is-visible");
  clearTimeout(toast.timer);
  if (duration > 0) toast.timer = setTimeout(() => node.classList.remove("is-visible"), duration);
}

export function showNotice(node, message, kind = 'success') {
  if (!node) return;
  node.className = `notice notice--${kind}`;
  const text = document.createElement('span');
  text.className = 'notice__text';
  text.textContent = message;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'notice__close';
  close.textContent = 'Kapat';
  close.setAttribute('aria-label', 'Mesajı kapat');
  close.addEventListener('click', () => { node.hidden = true; });
  node.replaceChildren(text, close);
  node.hidden = false;
}

export function localDateValue(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function currentTime() {
  return new Date().toTimeString().slice(0, 8);
}

export function formatDate(value) {
  if (!value) return "";
  const [year, month, day] = String(value).split("-");
  if (!year || !month || !day) return String(value);
  return `${day}.${month}.${year}`;
}

const moneyFormat = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatMoney(value) {
  return moneyFormat.format(Number(value) || 0);
}

export function formatCurrency(value, currency = "TRY") {
  const code = typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : 'TRY';
  return `${formatMoney(value)} ${code === 'TRY' ? 'TL' : code}`;
}

export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function calculateTotals(gross, vatRate) {
  const total = Number(gross) || 0;
  const rate = Number(vatRate) || 0;
  const net = roundMoney(total / (1 + rate / 100));
  const vat = roundMoney(total - net);
  return { net, vat, gross: roundMoney(total) };
}

export function normalizeText(value) {
  return String(value || "")
    .toLocaleUpperCase("tr-TR")
    .replace(/İ/g, "I")
    .replace(/İ/g, "I")
    .replace(/Ğ/g, "G")
    .replace(/Ü/g, "U")
    .replace(/Ş/g, "S")
    .replace(/Ö/g, "O")
    .replace(/Ç/g, "C")
    .replace(/[^\w\s.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function displayUpper(value) {
  return String(value || "").toLocaleUpperCase("tr-TR").replace(/\s+/g, " ").trim();
}

// Kullanıcıdan gelen metindeki HTML özel karakterlerini güvenli gösterime dönüştürür.
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, "&#096;");
}

export function slug(value) {
  return normalizeText(value).replace(/\s+/g, "-").toLowerCase() || "fatura";
}

export function customerDisplayName(item) {
  if (item?.customerType === "company" && item.title) return item.title;
  return [item?.firstName, item?.lastName].filter(Boolean).join(" ");
}

export function isValidTckn(value) {
  if (!/^[1-9]\d{10}$/.test(value)) return false;
  const digits = value.split("").map(Number);
  const odd = digits[0] + digits[2] + digits[4] + digits[6] + digits[8];
  const even = digits[1] + digits[3] + digits[5] + digits[7];
  const digit10 = ((odd * 7 - even) % 10 + 10) % 10;
  const digit11 = digits.slice(0, 10).reduce((sum, digit) => sum + digit, 0) % 10;
  return digits[9] === digit10 && digits[10] === digit11;
}

export function isValidVkn(value) {
  if (!/^\d{10}$/.test(value)) return false;
  let sum = 0;
  for (let index = 0; index < 9; index += 1) {
    const tmp = (Number(value[index]) + 9 - index) % 10;
    const calculated = tmp === 0 ? 0 : (tmp * 2 ** (9 - index)) % 9 || 9;
    sum += calculated;
  }
  return (10 - (sum % 10)) % 10 === Number(value[9]);
}

export function firmIsComplete(firm) {
  return Boolean(firm?.name?.trim() && firm.title?.trim() && firm.taxOffice?.trim() && /^\d{10}$/.test(String(firm.vkn || "").replace(/\D/g, "")));
}

export function issuerDetailsFromFirm(firm = {}) {
  return {
    issuerName: displayUpper(firm.title || firm.name),
    issuerVkn: String(firm.vkn || "").replace(/\D/g, "").slice(0, 10),
    issuerTaxOffice: displayUpper(firm.taxOffice),
    issuerAddress: displayUpper(firm.address),
  };
}

export function issuerDetailsFromDraft(draft = {}, firms = []) {
  const firm = firms.find((item) => item.key === draft.issuerKey) || {};
  const fallback = issuerDetailsFromFirm(firm);
  return {
    issuerName: displayUpper(draft.issuerName) || fallback.issuerName,
    issuerVkn: String(draft.issuerVkn || fallback.issuerVkn || "").replace(/\D/g, "").slice(0, 10),
    issuerTaxOffice: displayUpper(draft.issuerTaxOffice) || fallback.issuerTaxOffice,
    issuerAddress: displayUpper(draft.issuerAddress) || fallback.issuerAddress,
  };
}

export async function loadFirms() {
  const payload = await api("/api/firmalar");
  return payload.firms || [];
}

export async function persistFirm(firm) {
  if (!firmIsComplete(firm)) return null;
  const payload = {
    name: firm.name,
    title: firm.title,
    vkn: String(firm.vkn || "").replace(/\D/g, ""),
    taxOffice: firm.taxOffice,
    address: firm.address || "",
  };
  const result = firm.id
    ? await api(`/api/firmalar/${firm.id}`, { method: "PUT", body: JSON.stringify(payload) })
    : await api("/api/firmalar", { method: "POST", body: JSON.stringify(payload) });
  firm.id = result.firm.id;
  firm.key = result.firm.key;
  return firm;
}

export function scheduleFirmSave(firm, afterSave, onState) {
  firmAutosave.schedule(firm, afterSave, onState);
}

export function firmSaveStatus(firm) {
  return firmAutosave.status(firm);
}

export function withLocalDetails(saved, source) {
  return {
    ...saved,
    issueTime: source.issueTime || saved.issueTime,
    invoiceType: source.invoiceType || saved.invoiceType,
    quantity: source.quantity || saved.quantity,
    unit: source.unit || saved.unit,
    vatRate: source.vatRate || saved.vatRate,
    taxOffice: source.taxOffice || saved.taxOffice,
    raw: source.raw || "",
    sourceType: source.sourceType || saved.sourceType,
    sourceReference: source.sourceReference || "",
    taxIdProvided: source.taxIdProvided,
    taxIdConfirmed: source.taxIdConfirmed,
    addressDetected: source.addressDetected,
  };
}

function nextLocalNo(invoices, offset = 0) {
  const prefix = `YRL${new Date().getFullYear()}`;
  const currentMax = (invoices || []).reduce((maximum, invoice) => {
    const value = String(invoice.localNo || "");
    if (!value.startsWith(prefix)) return maximum;
    const sequence = Number(value.slice(prefix.length));
    return Number.isInteger(sequence) ? Math.max(maximum, sequence) : maximum;
  }, 0);
  return `${prefix}${String(currentMax + 1 + offset).padStart(9, "0")}`;
}

export function buildBulkInvoiceRecord(draft, invoices, sequenceOffset) {
  // İki toplu çözümleme yöntemi de taslak başına bir UUID üretir. Tekrar denemelerde ve seçim değişikliklerinde aynı kimliği koru.
  return buildInvoiceRecord({ ...draft, uuid: draft.uuid || draft.id }, invoices, sequenceOffset);
}

// Manuel veya toplu taslaktan sunucuya gönderilecek fatura nesnesini hazırlar.
export function buildInvoiceRecord(draft, invoices = [], sequenceOffset = 0) {
  const warnings = Array.isArray(draft.warnings) ? draft.warnings : [];
  return {
    ...draft,
    warnings,
    id: crypto.randomUUID(),
    localNo: nextLocalNo(invoices, sequenceOffset),
    officialNo: "",
    uuid: draft.uuid || crypto.randomUUID(),
    status: warnings.length ? "Kontrol" : "Hazır",
    createdAt: new Date().toISOString(),
    gibStatus: draft.gibStatus || "Entegratör bekliyor",
  };
}

export async function fillStatusStrip() {
  const todayCount = document.querySelector("#todayCount");
  if (!todayCount) return;
  try {
    const { today, ready, warning } = await api(`/api/faturalar/ozet?tarih=${localDateValue()}`);
    todayCount.textContent = today;
    const readyCount = document.querySelector("#readyCount");
    const warningCount = document.querySelector("#warningCount");
    if (readyCount) readyCount.textContent = ready;
    if (warningCount) warningCount.textContent = warning;
  } catch {
    // Özet sayaçlar yüklenemese de sayfa kullanılabilir durumda kalır.
  }
}

const NOTIFICATION_LABELS = {
  bilgi: "Bilgi",
  uyari: "Uyarı",
  basari: "Başarılı",
  hata: "Hata",
};

function notificationType(value) {
  return Object.hasOwn(NOTIFICATION_LABELS, value) ? value : "bilgi";
}

function notificationDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("tr-TR", { dateStyle: "short", timeStyle: "short" }).format(date);
}

function updateNotificationBadge(unreadCount) {
  const bellButton = document.querySelector("#bellButton");
  const badge = document.querySelector("#bellUnreadCount");
  if (!bellButton || !badge) return;
  const count = Math.max(0, Number(unreadCount) || 0);
  badge.hidden = count === 0;
  badge.textContent = count > 99 ? "99+" : String(count);
  bellButton.setAttribute("aria-label", count ? `Bildirimler, ${count} okunmamış` : "Bildirimler");
}

// Oturumdaki kullanıcıya ait bildirimleri sunucudan getirir.
export async function loadNotifications({ background = false } = {}) {
  const payload = await api(background ? "/api/bildirimler?arkaPlan=1" : "/api/bildirimler");
  return {
    notifications: Array.isArray(payload.notifications) ? payload.notifications : [],
    unreadCount: Math.max(0, Number(payload.unreadCount) || 0),
  };
}

let latestNotificationId;
let notificationRequestId = 0;
let lastUnreadCount;
let showNotificationPopups;

export async function refreshNotifications(options) {
  const requestId = ++notificationRequestId;
  const payload = await loadNotifications(options);
  if (requestId !== notificationRequestId) return payload;
  const { bellPanel, list, emptyNode, markAllButton } = ensureBellUi();
  updateNotificationBadge(payload.unreadCount);
  if (markAllButton) markAllButton.disabled = payload.unreadCount === 0;
  const newest = payload.notifications[0]?.id || null;
  const received = latestNotificationId !== undefined && newest && newest !== latestNotificationId;
  const changed = newest !== latestNotificationId || payload.unreadCount !== lastUnreadCount;
  if (bellPanel && !bellPanel.hidden && (!options?.background || changed)) {
    renderNotificationList(list, emptyNode, payload.notifications);
  }
  latestNotificationId = newest;
  lastUnreadCount = payload.unreadCount;
  const shown = showNotificationPopups?.(payload.notifications);
  if (received || shown) window.dispatchEvent(new CustomEvent("hizlifatura:notification-received", { detail: payload }));
  return payload;
}

function startNotificationRefresh() {
  let loading = false;
  async function check() {
    if (document.hidden || loading) return;
    loading = true;
    try {
      await refreshNotifications({ background: true });
    } catch (error) {
      if (error.status === 401) {
        window.clearInterval(timer);
        window.removeEventListener("focus", check);
        window.removeEventListener("pageshow", check);
        document.removeEventListener("visibilitychange", check);
      }
    } finally {
      loading = false;
    }
  }
  const timer = window.setInterval(check, 5_000);
  window.addEventListener("focus", check);
  window.addEventListener("pageshow", check);
  document.addEventListener("visibilitychange", check);
}

export function renderNotificationList(list, emptyNode, notifications) {
  if (!list) return;
  if (!notifications.length) {
    list.innerHTML = "";
    if (emptyNode) {
      emptyNode.hidden = false;
      emptyNode.textContent = "Yeni bildirim yok";
    }
    return;
  }
  if (emptyNode) emptyNode.hidden = true;
  list.innerHTML = notifications.map((notification) => {
    const type = notificationType(notification.tur);
    const unread = !notification.okundu;
    const classes = [
      "notification-list__action",
      `notification-list__action--${type}`,
      unread ? "is-unread" : "",
    ].filter(Boolean).join(" ");
    const detail = [NOTIFICATION_LABELS[type], notificationDate(notification.olusturulma)].filter(Boolean).join(" · ");
    const content = `<span class="notification-list__copy"><strong>${escapeHtml(notification.baslik || "Bildirim")}</strong><span>${escapeHtml(notification.mesaj || "")}</span><small>${escapeHtml(detail)}</small></span>`;
    const attributes = `class="${classes}" data-notification-id="${escapeAttr(notification.id)}" data-unread="${unread ? "true" : "false"}"`;
    const action = notification.baglanti
      ? `<a ${attributes} href="${escapeAttr(notification.baglanti)}">${content}</a>`
      : `<button ${attributes} type="button">${content}</button>`;
    return `<li class="notification-list__item">${action}</li>`;
  }).join("");
}

function dispatchNotificationChange() {
  window.dispatchEvent(new Event("hizlifatura:notifications-changed"));
}

export async function markNotificationRead(id) {
  const payload = await api(`/api/bildirimler/${encodeURIComponent(id)}/okundu`, { method: "PATCH" });
  dispatchNotificationChange();
  return payload.notification;
}

export async function markAllNotificationsRead() {
  const payload = await api("/api/bildirimler/okundu", { method: "POST" });
  dispatchNotificationChange();
  return payload;
}

export function bindNotificationList(list, afterChange) {
  if (!list || list.dataset.notificationBound === "1") return;
  list.dataset.notificationBound = "1";
  list.addEventListener("click", (event) => {
    const action = event.target.closest("[data-notification-id]");
    if (!action || action.dataset.unread !== "true") return;
    event.preventDefault();
    const href = action.getAttribute("href");
    action.setAttribute("aria-busy", "true");
    void markNotificationRead(action.dataset.notificationId)
      .then(async () => {
        if (href) {
          location.assign(href);
          return;
        }
        await afterChange?.();
      })
      .catch((error) => {
        toast(error instanceof Error ? error.message : "Bildirim okundu olarak işaretlenemedi.");
      })
      .finally(() => action.removeAttribute("aria-busy"));
  });
}

let topSearchToken = 0;

function closeSearchResults() {
  topSearchToken += 1;
  const panel = document.querySelector("#topnavResults");
  if (panel) panel.hidden = true;
  document.querySelector(".topnav__search button")?.setAttribute("aria-expanded", "false");
}

function invoiceSearchMarker(invoice) {
  return invoice.plate || invoice.officialNo || invoice.localNo || invoice.id || "";
}

function searchResultItem(href, title, detail, extra) {
  const line = extra
    ? `<span class="topnav__result-line"><span>${escapeHtml(detail)}</span><span>${escapeHtml(extra)}</span></span>`
    : detail
      ? `<span>${escapeHtml(detail)}</span>`
      : "";
  return `<li><a class="topnav__result" href="${escapeAttr(href)}"><strong>${escapeHtml(title)}</strong>${line}</a></li>`;
}

function renderSearchResults(invoices) {
  if (!invoices.length) return '<p class="topnav__empty">Fatura bulunamadı.</p>';
  const results = invoices.map((invoice) => searchResultItem(
      `archive.html?id=${encodeURIComponent(invoice.id)}`,
      customerDisplayName(invoice) || "Adsız alıcı",
      invoiceSearchMarker(invoice),
      formatCurrency(invoice.total, invoice.portalDetails?.currency),
  )).join("");
  return `<section class="topnav__results-group"><p class="topnav__results-title">Faturalar</p><ul>${results}</ul></section>`;
}

function ensureSearchPanel(form) {
  let panel = form.querySelector("#topnavResults");
  if (panel) return panel;
  panel = document.createElement("div");
  panel.id = "topnavResults";
  panel.className = "topnav__results";
  panel.hidden = true;
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-live", "polite");
  panel.setAttribute("aria-label", "Arama sonuçları");
  form.append(panel);
  return panel;
}

function showSearchResults(form, html) {
  const topnav = document.querySelector(".topnav");
  const menuButton = document.querySelector("#topnavMenu");
  const bellPanel = document.querySelector("#bellPanel");
  const bellButton = document.querySelector("#bellButton");
  topnav?.classList.remove("is-menu-open");
  menuButton?.setAttribute("aria-expanded", "false");
  if (bellPanel) bellPanel.hidden = true;
  bellButton?.setAttribute("aria-expanded", "false");
  const panel = ensureSearchPanel(form);
  panel.innerHTML = html;
  panel.hidden = false;
  form.querySelector("button")?.setAttribute("aria-expanded", "true");
}

// Üst menüdeki arama ifadesiyle fatura kayıtlarını sorgular.
async function runTopSearch(form) {
  const input = form.querySelector('input[name="q"]');
  const query = input?.value.trim() || "";
  if (!query) {
    closeSearchResults();
    return;
  }
  const token = ++topSearchToken;
  try {
    const params = new URLSearchParams({ q: query });
    const invoicePayload = await api(`/api/faturalar?${params}`);
    if (token !== topSearchToken) return;
    const invoices = Array.isArray(invoicePayload.invoices) ? invoicePayload.invoices : [];
    showSearchResults(form, renderSearchResults(invoices));
  } catch (error) {
    if (token !== topSearchToken) return;
    const message = error instanceof Error ? error.message : "Arama tamamlanamadı.";
    showSearchResults(form, `<p class="topnav__empty">${escapeHtml(message)}</p>`);
  }
}

function bindTopSearch(form) {
  if (form.dataset.searchBound === "1") return;
  form.dataset.searchBound = "1";
  form.removeAttribute("action");
  form.removeAttribute("method");
  ensureSearchPanel(form);
  const button = form.querySelector("button");
  button?.setAttribute("aria-controls", "topnavResults");
  button?.setAttribute("aria-expanded", "false");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void runTopSearch(form);
  });
  form.querySelector('input[name="q"]')?.addEventListener("input", closeSearchResults);
}

function closeTopnavPanels() {
  const topnav = document.querySelector(".topnav");
  const menuButton = document.querySelector("#topnavMenu");
  const bellPanel = document.querySelector("#bellPanel");
  const bellButton = document.querySelector("#bellButton");
  topnav?.classList.remove("is-menu-open");
  menuButton?.setAttribute("aria-expanded", "false");
  if (bellPanel) bellPanel.hidden = true;
  bellButton?.setAttribute("aria-expanded", "false");
  closeSearchResults();
}

function ensureBellUi() {
  const bellButton = document.querySelector("#bellButton");
  const bellPanel = document.querySelector("#bellPanel");
  if (!bellButton || !bellPanel) return { bellButton, bellPanel };
  let badge = bellButton.querySelector("#bellUnreadCount");
  if (!badge) {
    badge = document.createElement("span");
    badge.className = "topnav__badge";
    badge.id = "bellUnreadCount";
    badge.hidden = true;
    badge.setAttribute("aria-hidden", "true");
    bellButton.append(badge);
  }
  let header = bellPanel.querySelector(".topnav__panel-head");
  if (!header) {
    header = document.createElement("div");
    header.className = "topnav__panel-head";
    const title = bellPanel.querySelector(".topnav__panel-title") || document.createElement("p");
    title.className = "topnav__panel-title";
    header.append(title);
    bellPanel.prepend(header);
  }
  const title = header.querySelector(".topnav__panel-title");
  if (title) title.textContent = "Bildirimler";
  let markAllButton = header.querySelector("#bellMarkAllRead");
  if (!markAllButton) {
    markAllButton = document.createElement("button");
    markAllButton.id = "bellMarkAllRead";
    markAllButton.className = "btn btn--text";
    markAllButton.type = "button";
    markAllButton.textContent = "Tümünü okundu yap";
    header.append(markAllButton);
  }
  const list = bellPanel.querySelector("#bellList");
  list?.classList.add("notification-list");
  return { bellButton, bellPanel, list, emptyNode: bellPanel.querySelector("#bellEmpty"), markAllButton };
}

async function fillBell() {
  try {
    return await refreshNotifications();
  } catch (error) {
    const { list, emptyNode } = ensureBellUi();
    if (list) list.innerHTML = "";
    if (emptyNode) {
      emptyNode.hidden = false;
      emptyNode.textContent = error instanceof Error ? error.message : "Bildirimler alınamadı.";
    }
    return null;
  }
}

function initTopnav() {
  const topnav = document.querySelector(".topnav");
  if (!topnav || topnav.dataset.bound === "1") return;
  topnav.dataset.bound = "1";
  const bellUi = ensureBellUi();
  const menuButton = document.querySelector("#topnavMenu");
  menuButton?.addEventListener("click", () => {
    const open = !topnav.classList.contains("is-menu-open");
    const bellPanel = document.querySelector("#bellPanel");
    if (bellPanel) bellPanel.hidden = true;
    document.querySelector("#bellButton")?.setAttribute("aria-expanded", "false");
    topnav.classList.toggle("is-menu-open", open);
    menuButton.setAttribute("aria-expanded", open ? "true" : "false");
  });
  const bellButton = bellUi.bellButton;
  const bellPanel = bellUi.bellPanel;
  bellButton?.addEventListener("click", () => {
    const open = Boolean(bellPanel?.hidden);
    topnav.classList.remove("is-menu-open");
    menuButton?.setAttribute("aria-expanded", "false");
    if (bellPanel) bellPanel.hidden = !open;
    bellButton.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) void fillBell();
  });
  bellUi.markAllButton?.addEventListener("click", () => {
    void markAllNotificationsRead()
      .then(() => fillBell())
      .catch((error) => toast(error instanceof Error ? error.message : "Bildirimler güncellenemedi."));
  });
  bindNotificationList(bellUi.list, fillBell);
  window.addEventListener("hizlifatura:notifications-changed", () => {
    void refreshNotifications().catch(() => {
      // Bildirim isteği tamamlanamazsa mevcut sayaç korunur.
    });
  });
  document.querySelectorAll(".topnav__search").forEach(bindTopSearch);
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".topnav")) {
      closeTopnavPanels();
      return;
    }
    if (!event.target.closest("#topnavMenu") && !event.target.closest("#topnavPages")) {
      topnav.classList.remove("is-menu-open");
      menuButton?.setAttribute("aria-expanded", "false");
    }
    if (bellPanel && !event.target.closest(".topnav__bell")) {
      bellPanel.hidden = true;
      bellButton?.setAttribute("aria-expanded", "false");
    }
    if (!event.target.closest(".topnav__search")) closeSearchResults();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const focusInMenu = topnav.classList.contains("is-menu-open") && document.activeElement?.closest("#topnavPages");
    closeTopnavPanels();
    if (focusInMenu) menuButton?.focus();
  });
}

if (typeof document !== 'undefined') {
  initTopnav();
}

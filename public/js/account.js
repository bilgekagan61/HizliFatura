import { cleanName, cleanEmail, nameError, emailError, newPasswordError } from './account-validation.js';
import {
  api,
  bindNotificationList,
  csvEscape,
  customerDisplayName,
  escapeHtml,
  formatMoney,
  loadFirms,
  loadNotifications,
  markAllNotificationsRead,
  paintUser,
  renderNotificationList,
  requireSession,
  syncAdminNavigation,
  toast,
} from "./common.js";
import { bindCreditSection } from "./account-credits.js";
import { bindSupportSection } from "./account-support.js";
import { bindPilotAdmin } from "./pilot-admin.js";

let loadCreditSection;
let loadPilotSection;
let loadSystemSection;
let loadSupportSection;

function showSection(name) {
  document.querySelectorAll(".account-menu__item").forEach((button) => {
    const selected = button.dataset.section === name;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-current", selected ? "true" : "false");
  });
  document.querySelectorAll(".account-section").forEach((section) => {
    section.hidden = section.dataset.section !== name;
  });
  if (name === "notices") {
    void loadAccountNotifications().catch((error) => showNotificationError(error));
  }
  if (name === 'sessions') void loadActiveSessions();
  if (name === "credits" || name === "creditRequests") void loadCreditSection();
  if (name === "overview") void loadAdminOverview();
  if (name === "support") void loadSupportSection();
  if (name === "users") void loadManagedUsers();
  if (name === "pilot") void loadPilotSection?.();
  if (name === "system") loadSystemSection?.();
}

async function loadAdminOverview() {
  const status = document.querySelector('#overviewStatus');
  status.textContent = 'Bekleyen işlemler yükleniyor…';
  try {
    const { support, credits, applications } = await api('/api/yonetim/ozet');
    document.querySelector('#overviewSupport').textContent = support;
    document.querySelector('#overviewCredits').textContent = credits;
    document.querySelector('#overviewApplications').textContent = applications;
    status.textContent = '';
  } catch (error) {
    status.textContent = error.message;
  }
}

async function loadManagedUsers() {
  const status = document.querySelector('#adminUserListStatus');
  status.textContent = 'Hesaplar yükleniyor…';
  try {
    const { users } = await api('/api/kullanicilar');
    document.querySelector('#adminUserList').innerHTML = users.map((account) => `
      <li class="account-credits__row">
        <div><strong>${escapeHtml(account.name)}</strong><small>${escapeHtml(account.email)}</small></div>
        <span class="chip">${escapeHtml(account.role)}</span>
      </li>
    `).join('');
    status.textContent = users.length ? '' : 'Kayıtlı hesap bulunamadı.';
  } catch (error) {
    status.textContent = error.message;
  }
}

function bindSystemSection() {
  const health = document.querySelector("#systemHealth");
  const gib = document.querySelector("#systemGibEnvironment");
  const backupState = document.querySelector("#systemBackupState");
  const backupButton = document.querySelector("#systemBackupButton");
  const feedback = document.querySelector("#systemBackupFeedback");
  const backupLabels = { suruyor: "Sürüyor", basarili: "Başarılı", basarisiz: "Başarısız" };

  function renderBackup(backup) {
    const timestamp = backup?.finishedAt || backup?.startedAt;
    const date = timestamp ? sessionTime(timestamp) : "";
    const status = backup?.status;
    backupState.dataset.state = status === "basarili" ? "ok" : status === "basarisiz" ? "error" : "";
    backupState.textContent = backup
      ? [date, backupLabels[status], status === "basarisiz" ? backup.summary : ""].filter(Boolean).join(" · ")
      : "Henüz yedek alınmadı";
  }

  async function refreshBackup() {
    try {
      const { backup } = await api("/api/yedek");
      renderBackup(backup);
      return backup;
    } catch {
      backupState.dataset.state = "error";
      backupState.textContent = "Yedek durumu alınamadı.";
      return null;
    }
  }

  backupButton.addEventListener("click", async () => {
    backupButton.disabled = true;
    backupButton.textContent = "Yedek alınıyor…";
    feedback.textContent = "";
    try {
      const { backup } = await api("/api/yedek", { method: "POST" });
      renderBackup(backup);
      feedback.textContent = "Yedek alındı.";
    } catch (error) {
      const message = error instanceof Error ? error.message : "Yedek alınamadı.";
      const latest = await refreshBackup();
      if (latest?.summary !== message) feedback.textContent = message;
    } finally {
      backupButton.disabled = false;
      backupButton.textContent = "Yedek al";
    }
  });

  return () => {
    void api("/api/health").then(({ ok }) => {
      health.textContent = ok ? "Çalışıyor" : "Kontrol gerekli";
      health.dataset.state = ok ? "ok" : "error";
    }).catch(() => {
      health.textContent = "Kontrol gerekli";
      health.dataset.state = "error";
    });
    void api("/api/gib/status").then(({ environment, enabled }) => {
      gib.textContent = !enabled ? "Kapalı" : environment === "PROD" ? "Canlı" : "Test";
      gib.dataset.state = enabled && environment === "PROD" ? "ok" : "";
    }).catch(() => {
      gib.textContent = "Alınamadı";
      gib.dataset.state = "error";
    });
    if (!backupButton.disabled) {
      backupButton.disabled = true;
      void refreshBackup().finally(() => { backupButton.disabled = false; });
    }
  };
}

let sessionsLoading = false;
let sessionsMutating = false;
let hasOtherSessions = false;

function setSessionControlsBusy(busy) {
  document.querySelector('#refreshSessionsBtn').disabled = busy;
  document.querySelector('#closeOtherSessionsBtn').disabled = busy || !hasOtherSessions;
  document.querySelectorAll('[data-close-session]').forEach((button) => { button.disabled = busy; });
}

async function closeActiveSessions(session = null) {
  if (sessionsLoading || sessionsMutating) return;
  const message = session
    ? session.current ? 'Bu oturum kapatılacak ve giriş ekranına döneceksiniz. Devam edilsin mi?'
      : `${session.device || 'Seçilen tarayıcı'} oturumu kapatılsın mı?`
    : 'Diğer tüm oturumlar kapatılacak. Bu oturum açık kalacak. Devam edilsin mi?';
  if (!window.confirm(message)) return;
  sessionsMutating = true;
  setSessionControlsBusy(true);
  const status = document.querySelector('#sessionsStatus');
  status.textContent = 'Oturumlar kapatılıyor…';
  let completed = false;
  try {
    const path = session ? `/api/hesap/oturumlar/${encodeURIComponent(session.id)}` : '/api/hesap/oturumlar';
    const result = await api(path, { method: 'DELETE' });
    if (result.current) {
      location.replace('login.html');
      return;
    }
    toast(session ? 'Oturum kapatıldı.' : `${result.closedCount} diğer oturum kapatıldı. Bu oturum açık kaldı.`);
    completed = true;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Oturum kapatılamadı. Yeniden deneyin.';
  } finally {
    sessionsMutating = false;
    setSessionControlsBusy(false);
  }
  if (completed) await loadActiveSessions();
}

function sessionTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Bilinmiyor' : date.toLocaleString('tr-TR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

async function loadActiveSessions() {
  if (sessionsLoading || sessionsMutating) return;
  sessionsLoading = true;
  const list = document.querySelector('#activeSessionList');
  const status = document.querySelector('#sessionsStatus');
  hasOtherSessions = false;
  setSessionControlsBusy(true);
  list.replaceChildren();
  list.setAttribute('aria-busy', 'true');
  status.textContent = 'Oturumlar yükleniyor…';
  try {
    const payload = await api('/api/hesap/oturumlar');
    const sessions = payload.sessions || [];
    hasOtherSessions = sessions.some((session) => !session.current);
    for (const session of sessions) {
      const item = document.createElement('li');
      item.className = 'account-session';
      const heading = document.createElement('div');
      heading.className = 'account-session__heading';
      const device = document.createElement('strong');
      device.textContent = session.device || 'Bilinmeyen tarayıcı';
      heading.append(device);
      if (session.current) {
        const badge = document.createElement('span');
        badge.className = 'account-session__badge';
        badge.textContent = 'Bu oturum';
        heading.append(badge);
      }
      const details = document.createElement('dl');
      details.className = 'account-session__details';
      for (const [label, value] of [
        ['Giriş zamanı', sessionTime(session.createdAt)],
        ['Son etkinlik', sessionTime(session.lastActiveAt)],
        ['Bağlantı adresi', session.ipAddress || 'Bilinmiyor'],
      ]) {
        const field = document.createElement('div');
        const term = document.createElement('dt');
        const description = document.createElement('dd');
        term.textContent = label;
        description.textContent = value;
        field.append(term, description);
        details.append(field);
      }
      item.append(heading, details);
      const actions = document.createElement('div');
      actions.className = 'account-session__actions';
      const closeButton = document.createElement('button');
      closeButton.type = 'button';
      closeButton.className = 'btn btn--text account-session__close';
      closeButton.dataset.closeSession = session.id;
      closeButton.textContent = 'Oturumu kapat';
      closeButton.setAttribute('aria-label', `${session.device || 'Tarayıcı'}${session.current ? ', bu oturum' : ''} oturumunu kapat`);
      closeButton.addEventListener('click', () => { void closeActiveSessions(session); });
      actions.append(closeButton);
      item.append(actions);
      list.append(item);
    }
    status.textContent = sessions.length ? `${sessions.length} aktif oturum` : 'Aktif oturum bulunamadı.';
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Oturumlar yüklenemedi. Yeniden deneyin.';
  } finally {
    list.setAttribute('aria-busy', 'false');
    sessionsLoading = false;
    setSessionControlsBusy(false);
  }
}

function showNotificationError(error) {
  const list = document.querySelector("#accountNoticeList");
  const emptyNode = document.querySelector("#accountNoticeEmpty");
  if (list) list.innerHTML = "";
  if (emptyNode) {
    emptyNode.hidden = false;
    emptyNode.textContent = error instanceof Error ? error.message : "Bildirimler alınamadı.";
  }
}

function renderAccountNotifications(payload) {
  renderNotificationList(
    document.querySelector("#accountNoticeList"),
    document.querySelector("#accountNoticeEmpty"),
    payload.notifications,
  );
  const markAllButton = document.querySelector("#accountMarkAllRead");
  if (markAllButton) markAllButton.disabled = payload.unreadCount === 0;
}

async function loadAccountNotifications() {
  renderAccountNotifications(await loadNotifications());
}

function firmName(firms, key) {
  return firms.find((firm) => firm.key === key)?.name || "";
}

function downloadInvoiceCsv(invoices, firms) {
  const headers = ["Tarih", "No", "Durum", "Firma", "Alici", "TCKN/VKN", "Adres", "Plaka", "Telefon", "Matrah", "KDV", "Toplam"];
  const csvRows = invoices.map((invoice) => [
    invoice.issueDate,
    invoice.officialNo || invoice.localNo,
    invoice.status,
    invoice.issuerName || firmName(firms, invoice.issuerKey),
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
  link.download = "faturalar.csv";
  link.click();
  URL.revokeObjectURL(link.href);
}

function bindAdminUserForm() {
  const form = document.querySelector('#adminUserForm');
  const status = document.querySelector('#adminUserStatus');
  const panel = document.querySelector('#adminUserLinkPanel');
  const link = document.querySelector('#adminUserSetupLink');
  const info = document.querySelector('#adminUserLinkInfo');
  const copyStatus = document.querySelector('#adminUserCopyStatus');
  const submit = form.querySelector('button[type="submit"]');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const data = Object.fromEntries(new FormData(form));
    const error = nameError(data.name) || emailError(data.email);
    if (error) {
      panel.hidden = true;
      status.textContent = error;
      return;
    }
    submit.disabled = true;
    status.textContent = 'Hesap oluşturuluyor…';
    panel.hidden = true;
    link.value = '';
    copyStatus.textContent = '';
    try {
      const result = await api('/api/kullanicilar', {
        method: 'POST', body: JSON.stringify({ name: cleanName(data.name), email: cleanEmail(data.email) }),
      });
      link.value = new URL(result.resetPath, location.href).href;
      info.textContent = `${result.email} · Son kullanım ${new Date(result.expiresAt).toLocaleString('tr-TR')}`;
      panel.hidden = false;
      status.textContent = 'Hesap oluşturuldu. Bağlantıyı yalnızca hesap sahibiyle paylaşın.';
      form.reset();
      void loadManagedUsers();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  document.querySelector('#copyAdminUserLink').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link.value);
      copyStatus.textContent = 'Bağlantı kopyalandı.';
    } catch {
      link.focus();
      link.select();
      copyStatus.textContent = 'Bağlantı seçildi. Klavyenizden kopyalayabilirsiniz.';
    }
  });

  return ({ name, email }) => {
    document.querySelector('#adminCreateUser').open = true;
    form.elements.namedItem('name').value = name;
    form.elements.namedItem('email').value = email;
    form.elements.namedItem('name').focus();
  };
}

const user = await requireSession();
if (user) {
  const nameInput = document.querySelector("#accountName");
  nameInput.value = user.adSoyad || "";
  document.querySelector("#accountEmail").value = user.email || "";
  document.querySelector("#accountRole").value = user.role || "";

  const isAdmin = user.roleCode === "sistem_yoneticisi";
  loadCreditSection = bindCreditSection(isAdmin);
  loadSupportSection = bindSupportSection(isAdmin);
  const sectionHashes = {
    overview: "#yonetim", support: "#destek-talepleri", credits: "#kontorlerim", creditRequests: "#kontor-talepleri",
    system: "#sistem-ayarlari", pilot: "#basvurular", users: "#kullanicilar",
  };
  const adminSections = new Set(["overview", "creditRequests", "system", "pilot", "users"]);
  document.querySelector(".account-menu__item[data-section='data']").hidden = isAdmin;
  document.querySelector(".account-menu__item[data-section='credits']").hidden = isAdmin;
  document.querySelector("#accountMemberSupport").hidden = isAdmin;
  if (isAdmin) {
    document.querySelector("#accountPageTitle").textContent = "Yönetim Paneli";
    document.querySelector("#accountAdminMenu").hidden = false;
    document.querySelector("#accountPersonalLabel").hidden = false;
    loadSystemSection = bindSystemSection();
    const fillAdminUser = bindAdminUserForm();
    loadPilotSection = bindPilotAdmin((application) => {
      navigateSection("users");
      fillAdminUser(application);
    });
  }
  function canOpenSection(name) {
    if (name === "credits" || name === "data") return !isAdmin;
    return isAdmin || !adminSections.has(name);
  }
  function navigateSection(name) {
    if (!canOpenSection(name)) return;
    const hash = sectionHashes[name] || "";
    if (location.hash !== hash) history.replaceState(null, "", location.pathname + location.search + hash);
    showSection(name);
    if (isAdmin) syncAdminNavigation();
  }
  document.querySelectorAll(".account-menu__item").forEach((button) => {
    button.addEventListener("click", () => navigateSection(button.dataset.section));
  });
  document.querySelectorAll("[data-account-nav]").forEach((button) => {
    button.addEventListener("click", () => navigateSection(button.dataset.accountNav));
  });
  function showLinkedSection() {
    const match = Object.keys(sectionHashes).find((name) => sectionHashes[name] === location.hash);
    if (isAdmin && match === "credits") {
      navigateSection("creditRequests");
      return;
    }
    showSection(match && canOpenSection(match) ? match : isAdmin ? "overview" : "profile");
    if (isAdmin) syncAdminNavigation();
  }
  window.addEventListener("hashchange", showLinkedSection);
  showLinkedSection();
  document.querySelector('#refreshSessionsBtn').addEventListener('click', () => { void loadActiveSessions(); });
  document.querySelector('#closeOtherSessionsBtn').addEventListener('click', () => { void closeActiveSessions(); });

  const profileForm = document.querySelector("#profileForm");
  const profileStatus = document.querySelector("#profileStatus");
  profileForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    profileStatus.textContent = nameError(nameInput.value);
    if (profileStatus.textContent) return;
    try {
      const payload = await api("/api/hesap", {
        method: "PATCH",
        body: JSON.stringify({ adSoyad: cleanName(nameInput.value) }),
      });
      nameInput.value = payload.user?.adSoyad || nameInput.value;
      paintUser(payload.user || user);
      profileStatus.textContent = "Ad soyad kaydedildi.";
    } catch (error) {
      profileStatus.textContent = error instanceof Error ? error.message : "Ad soyad kaydedilemedi.";
    }
  });

  const form = document.querySelector("#passwordForm");
  const status = document.querySelector("#passwordStatus");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const currentPassword = form.currentPassword.value;
    const newPassword = form.newPassword.value;
    const confirmPassword = form.confirmPassword.value;
    const error = newPasswordError(newPassword);
    if (error) {
      status.textContent = error;
      return;
    }
    if (newPassword !== confirmPassword) {
      status.textContent = "Yeni parola tekrarı eşleşmiyor.";
      return;
    }
    status.textContent = "";
    try {
      await api("/api/hesap", {
        method: "PUT",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      form.reset();
      status.textContent = 'Parola güncellendi. Tüm oturumlar kapatıldı. Yeniden giriş yapın.';
      location.replace('login.html');
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Parola güncellenemedi.";
    }
  });

  const recoveryForm = document.querySelector('#adminRecoveryForm');
  document.querySelector('#adminRecovery').hidden = user.roleCode !== 'sistem_yoneticisi';
  recoveryForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = document.querySelector('#adminRecoveryStatus');
    const link = document.querySelector('#adminRecoveryLink');
    const submit = recoveryForm.querySelector('button[type="submit"]');
    message.textContent = '';
    link.hidden = true;
    link.removeAttribute('href');
    message.textContent = emailError(recoveryForm.email.value);
    if (message.textContent) return;
    submit.disabled = true;
    try {
      const result = await api('/api/kullanicilar/sifre-sifirlama', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail(recoveryForm.email.value), currentPassword: recoveryForm.currentPassword.value }),
      });
      link.href = new URL(result.resetPath, location.href).href;
      link.textContent = 'Sıfırlama bağlantısını aç';
      link.hidden = false;
      message.textContent = 'Bağlantı 30 dakika geçerlidir ve bir kez kullanılabilir. Yalnızca hesap sahibiyle paylaşın.';
    } catch (error) {
      message.textContent = error.message || 'Bağlantı oluşturulamadı.';
    } finally {
      recoveryForm.currentPassword.value = '';
      submit.disabled = false;
    }
  });

  const appearance = window.hizliFaturaAppearance;
  const appearanceInputs = document.querySelectorAll('input[name="theme"], input[name="density"]');
  const syncAppearance = () => appearanceInputs.forEach((input) => {
    input.checked = input.value === appearance.get(input.name);
  });
  syncAppearance();
  appearanceInputs.forEach((input) => {
    input.addEventListener("change", () => {
      if (input.checked) appearance.set(input.name, input.value);
    });
  });
  window.addEventListener('storage', syncAppearance);

  const noticeList = document.querySelector("#accountNoticeList");
  bindNotificationList(noticeList, loadAccountNotifications);
  const markAllNoticesButton = document.querySelector("#accountMarkAllRead");
  markAllNoticesButton?.addEventListener("click", async () => {
    markAllNoticesButton.disabled = true;
    try {
      await markAllNotificationsRead();
      await loadAccountNotifications();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Bildirimler güncellenemedi.");
    }
  });
  window.addEventListener("hizlifatura:notifications-changed", () => {
    void loadAccountNotifications().catch((error) => showNotificationError(error));
  });
  window.addEventListener("hizlifatura:notification-received", ({ detail }) => {
    renderAccountNotifications(detail);
    if (isAdmin && !document.querySelector("#yonetim").hidden) void loadAdminOverview();
  });
  try {
    await loadAccountNotifications();
  } catch (error) {
    showNotificationError(error);
  }

  const exportStatus = document.querySelector("#exportStatus");
  document.querySelector("#exportInvoicesBtn").addEventListener("click", async () => {
    exportStatus.textContent = "";
    try {
      const [firms, payload] = await Promise.all([
        loadFirms(),
        api("/api/faturalar"),
      ]);
      const invoices = payload.invoices || [];
      if (!invoices.length) {
        exportStatus.textContent = "Dışa aktarılacak fatura yok.";
        return;
      }
      downloadInvoiceCsv(invoices, firms);
      exportStatus.textContent = `${invoices.length} fatura indirildi.`;
    } catch (error) {
      exportStatus.textContent = error instanceof Error ? error.message : "Faturalar indirilemedi.";
    }
  });
}

import {
  DENSITY_KEY,
  api,
  applyDensity,
  bindNotificationList,
  csvEscape,
  customerDisplayName,
  formatMoney,
  loadFirms,
  loadNotifications,
  markAllNotificationsRead,
  paintUser,
  renderNotificationList,
  requireSession,
  toast,
} from "./common.js";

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

async function loadAccountNotifications() {
  const payload = await loadNotifications();
  renderNotificationList(
    document.querySelector("#accountNoticeList"),
    document.querySelector("#accountNoticeEmpty"),
    payload.notifications,
  );
  const markAllButton = document.querySelector("#accountMarkAllRead");
  if (markAllButton) markAllButton.disabled = payload.unreadCount === 0;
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

const user = await requireSession();
if (user) {
  const nameInput = document.querySelector("#accountName");
  nameInput.value = user.adSoyad || "";
  document.querySelector("#accountEmail").value = user.email || "";
  document.querySelector("#accountRole").value = user.role || "";

  document.querySelectorAll(".account-menu__item").forEach((button) => {
    button.addEventListener("click", () => showSection(button.dataset.section));
  });

  const profileForm = document.querySelector("#profileForm");
  const profileStatus = document.querySelector("#profileStatus");
  profileForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    profileStatus.textContent = "";
    try {
      const payload = await api("/api/hesap", {
        method: "PATCH",
        body: JSON.stringify({ adSoyad: nameInput.value }),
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
    if (newPassword.length < 8) {
      status.textContent = "Yeni parola en az 8 karakter olmalıdır.";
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
      status.textContent = "Parola güncellendi.";
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Parola güncellenemedi.";
    }
  });

  const density = (() => {
    try {
      return localStorage.getItem(DENSITY_KEY) === "siki" ? "siki" : "rahat";
    } catch {
      return "rahat";
    }
  })();
  document.querySelectorAll('input[name="density"]').forEach((input) => {
    input.checked = input.value === density;
    input.addEventListener("change", () => {
      if (!input.checked) return;
      try {
        localStorage.setItem(DENSITY_KEY, input.value);
      } catch {
        // The spacing still changes for this visit when storage is blocked.
      }
      applyDensity(input.value);
    });
  });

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

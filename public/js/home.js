import {
  api,
  customerDisplayName,
  escapeHtml,
  formatCurrency,
  loadFirms,
  localDateValue,
  paintIcons,
  requireSession,
} from "./common.js";

function firmName(firms, key) {
  return firms.find((firm) => firm.key === key)?.name || key || "";
}

const BACKUP_LABELS = {
  suruyor: "Sürüyor",
  basarili: "Başarılı",
  basarisiz: "Başarısız",
};

function renderBackup(backup, user) {
  const state = document.querySelector("#dashboardBackupState");
  const actions = document.querySelector("#backupActions");
  const error = document.querySelector("#backupError");
  if (actions) actions.hidden = user?.roleCode !== "sistem_yoneticisi";
  if (!state) return;
  if (!backup) {
    state.textContent = "Henüz yedek alınmadı";
    state.className = "";
    if (error) error.hidden = true;
    return;
  }
  const when = backup.finishedAt || backup.startedAt;
  const dateText = when
    ? new Intl.DateTimeFormat("tr-TR", { dateStyle: "short", timeStyle: "short" }).format(new Date(when))
    : "";
  const label = BACKUP_LABELS[backup.status] || backup.status || "";
  const detail = backup.status === "basarisiz" ? backup.summary : "";
  state.textContent = [dateText, label, detail].filter(Boolean).join(" · ");
  state.className = backup.status === "basarili" ? "status--ok" : backup.status === "basarisiz" ? "" : "status--test";
  if (error) error.hidden = true;
}

function renderDashboard(user, firms, invoices, backup) {
  const today = localDateValue();
  const todayCount = invoices.filter((invoice) => invoice.issueDate === today).length;
  const readyCount = invoices.filter((invoice) => invoice.status === "Hazır").length;
  const warningCount = invoices.filter((invoice) => invoice.warnings?.length || invoice.status === "Kontrol").length;
  const gibCount = invoices.filter((invoice) => String(invoice.status || "").includes("GİB")).length;
  document.querySelector("#dashboardUserName").textContent = (user.name || "Kullanıcı").split(" ")[0];
  document.querySelector("#dashboardFirmName").textContent = firms[0]?.name || "Firma seçilmedi";
  renderBackup(backup, user);
  document.querySelector("#dashboardDateLabel").textContent = new Intl.DateTimeFormat("tr-TR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date());
  document.querySelector("#homeTodayCount").textContent = todayCount;
  document.querySelector("#homeReadyCount").textContent = readyCount;
  document.querySelector("#homeWarningCount").textContent = warningCount;
  document.querySelector("#homeGibCount").textContent = gibCount;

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

const user = await requireSession();
if (user) {
  const creditBalance = document.querySelector("#homeCreditBalance");
  void api("/api/kontor").then(({ balance }) => {
    creditBalance.textContent = new Intl.NumberFormat("tr-TR").format(balance);
    creditBalance.parentElement.classList.toggle("home__credits--negative", balance < 0);
  }).catch(() => { creditBalance.textContent = "Alınamadı"; });
  try {
    const [firms, invoicePayload, backupPayload] = await Promise.all([
      loadFirms(),
      api("/api/faturalar"),
      api("/api/yedek"),
    ]);
    renderDashboard(user, firms, invoicePayload.invoices || [], backupPayload.backup);
    const backupButton = document.querySelector("#backupButton");
    backupButton?.addEventListener("click", async () => {
      const error = document.querySelector("#backupError");
      backupButton.disabled = true;
      backupButton.textContent = "Yedek alınıyor...";
      if (error) error.hidden = true;
      try {
        const result = await api("/api/yedek", { method: "POST" });
        renderBackup(result.backup, user);
      } catch (requestError) {
        if (error) {
          error.hidden = false;
          error.textContent = requestError instanceof Error ? requestError.message : "Yedek alınamadı.";
        }
        try {
          const latest = await api("/api/yedek");
          renderBackup(latest.backup, user);
        } catch {
          // The short error above stays visible when the status row cannot be refreshed.
        }
      } finally {
        backupButton.disabled = false;
        backupButton.textContent = "Yedek al";
      }
    });
  } catch (error) {
    const { toast } = await import("./common.js");
    toast(error instanceof Error ? error.message : "Ana sayfa verileri yüklenemedi.");
  }
  paintIcons();
}

import { api, escapeHtml } from './common.js';

const quantity = new Intl.NumberFormat('tr-TR');
const statusLabel = { bekliyor: 'Onay bekliyor', onaylandi: 'Onaylandı', reddedildi: 'Reddedildi' };
const dateFormat = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
const usageDateFormat = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' });
const empty = (message) => `<li class="u-muted">${message}</li>`;

export function bindCreditSection(isAdmin) {
  const section = document.querySelector(isAdmin ? '#kontor-talepleri' : '#kontorlerim');
  const balance = section.querySelector('#creditBalance');
  const status = section.querySelector(isAdmin ? '#creditRequestsStatus' : '#creditStatus');
  const packages = section.querySelector('#creditPackages');
  const pendingHint = section.querySelector('#creditPendingHint');
  const requests = section.querySelector('#creditRequests');
  const movements = section.querySelector('#creditMovements');
  const pending = section.querySelector('#creditPending');
  let account;
  let busy = false;

  function render() {
    const packageNames = new Map(account.packages.map((pack) => [pack.code, pack.name]));
    if (isAdmin) {
      pending.innerHTML = account.pending.map((request) => `<li class="account-credits__row">
        <div><strong>${escapeHtml(request.email)}</strong><small>${escapeHtml(packageNames.get(request.code) || request.code)} · ${quantity.format(request.quantity)} kontör · ${dateFormat.format(new Date(request.createdAt))}</small></div>
        <div class="account-credits__actions">
          <button class="btn btn--primary" type="button" data-credit-request="${escapeHtml(request.id)}" data-credit-decision="onay">Onayla</button>
          <button class="btn" type="button" data-credit-request="${escapeHtml(request.id)}" data-credit-decision="red">Reddet</button>
        </div>
      </li>`).join('') || empty('Bekleyen kontör talebi yok.');
      return;
    }

    const pendingRequest = account.requests.find((request) => request.status === 'bekliyor');
    pendingHint.hidden = !pendingRequest;
    balance.textContent = quantity.format(account.balance);
    balance.classList.toggle('account-credits__negative', account.balance < 0);
    packages.innerHTML = account.packages.map((pack) => {
      const awaitingApproval = pendingRequest?.code === pack.code;
      const label = awaitingApproval ? 'Onay bekleniyor' : 'Paket talep et';
      return `<div class="account-credits__package">
      <h4>${escapeHtml(pack.name)}</h4><p><strong>${quantity.format(pack.quantity)}</strong> kontör</p>
      <button class="btn btn--primary" type="button" data-credit-package="${escapeHtml(pack.code)}"
        aria-label="${escapeHtml(pack.name)} paketi, ${label}" ${pendingRequest ? 'disabled' : ''}>${label}</button>
    </div>`;
    }).join('');
    requests.innerHTML = account.requests.map((request) => `<li class="account-credits__row">
      <div><strong>${escapeHtml(packageNames.get(request.code) || request.code)}</strong><small>${dateFormat.format(new Date(request.createdAt))}</small></div>
      <span>${quantity.format(request.quantity)} kontör</span><span class="chip ${request.status === 'bekliyor' ? 'chip--warn' : ''}">${statusLabel[request.status]}</span>
    </li>`).join('') || empty('Henüz paket talebiniz yok.');
    movements.innerHTML = account.dailyUsage.map((usage) => `<li class="account-credits__row">
      <strong>${usageDateFormat.format(new Date(`${usage.day}T00:00:00`))}</strong>
      <span>${quantity.format(usage.used)} kontör harcandı</span>
    </li>`).join('') || empty('Son 7 günde kontör kullanımı yok.');
  }

  async function load() {
    account = await api(isAdmin ? '/api/kontor/talepler' : '/api/kontor?detay=1');
    render();
  }

  section.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-credit-package], [data-credit-decision]');
    if (!button || busy) return;
    const { creditPackage, creditRequest, creditDecision } = button.dataset;
    const path = creditPackage ? '/api/kontor/talepler' : `/api/kontor/talepler/${encodeURIComponent(creditRequest)}/karar`;
    const body = creditPackage ? { packageCode: creditPackage } : { decision: creditDecision };
    const message = creditPackage ? 'Paket talebiniz alındı.' : creditDecision === 'onay' ? 'Paket hesaba yüklendi.' : 'Paket talebi reddedildi.';
    busy = true;
    status.textContent = 'İşleniyor…';
    section.querySelectorAll('[data-credit-package], [data-credit-decision]').forEach((control) => { control.disabled = true; });
    let saved = false;
    try {
      const { request } = await api(path, { method: 'POST', body: JSON.stringify(body) });
      saved = true;
      if (isAdmin) account.pending = account.pending.filter((item) => item.id !== request.id);
      else account.requests = [request, ...account.requests];
      render();
      await load();
      status.textContent = message;
    } catch (error) {
      status.textContent = saved ? `${message} Liste güncellenemedi.` : error.message;
      if (account) render();
    } finally {
      busy = false;
    }
  });

  async function refresh() {
    if (busy) return;
    busy = true;
    status.textContent = isAdmin ? 'Kontör talepleri yükleniyor…' : 'Kontörler yükleniyor…';
    try {
      await load();
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
    }
  }

  section.querySelector('#refreshCreditRequests')?.addEventListener('click', () => { void refresh(); });
  if (isAdmin) {
    window.addEventListener('hizlifatura:notifications-changed', () => {
      if (!section.hidden) void refresh();
    });
  }
  const creditLink = isAdmin ? 'account.html#kontor-talepleri' : 'account.html#kontorlerim';
  window.addEventListener('hizlifatura:notification-received', ({ detail }) => {
    if (!section.hidden && detail.notifications.some(({ baglanti }) => baglanti === creditLink)) void refresh();
  });
  window.addEventListener('pageshow', (event) => { if (event.persisted && !section.hidden) void refresh(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !section.hidden) void refresh();
  });
  return refresh;
}

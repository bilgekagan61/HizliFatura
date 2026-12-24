// Normal kullanıcının kontör talepleri ile yöneticinin onay ekranını bağlar.
import { api, escapeHtml } from './common.js';

const quantity = new Intl.NumberFormat('tr-TR');
const statusLabel = { bekliyor: 'Onay bekliyor', onaylandi: 'Onaylandı', reddedildi: 'Reddedildi' };
const dateFormat = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' });
const usageDateFormat = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' });
const empty = (message) => `<li class="u-muted">${message}</li>`;

// Yönetici geçmişini kullanıcı ve işlem türüne göre sunucudan sayfalı olarak yükler.
function bindCreditHistory(section) {
  const userFilter = section.querySelector('#creditHistoryUser');
  const typeFilter = section.querySelector('#creditHistoryType');
  const startFilter = section.querySelector('#creditHistoryStart');
  const endFilter = section.querySelector('#creditHistoryEnd');
  const clearFilters = section.querySelector('#creditHistoryClear');
  const status = section.querySelector('#creditHistoryStatus');
  const table = section.querySelector('#creditHistoryTable');
  const rows = section.querySelector('#creditHistoryRows');
  const more = section.querySelector('#creditHistoryMore');
  const labels = { yukleme: 'Yüklendi', red: 'Reddedildi' };
  const chips = { yukleme: 'chip--ok', red: 'chip--danger' };
  let nextBefore = null;
  let requestNumber = 0;

  async function loadUsers() {
    const { users } = await api('/api/kullanicilar');
    const selected = userFilter.value;
    userFilter.replaceChildren(new Option('Tüm kullanıcılar', ''));
    for (const user of [...users].sort((a, b) => a.name.localeCompare(b.name, 'tr'))) {
      const label = user.email && user.email !== user.name ? `${user.name} (${user.email})` : user.name;
      userFilter.add(new Option(label, user.id));
    }
    userFilter.value = selected;
    if (userFilter.selectedIndex < 0) userFilter.value = '';
  }

  function rowMarkup(entry, packageNames) {
    const packageName = packageNames.get(entry.packageCode) || entry.packageCode || 'Kontör paketi';
    const detail = entry.type === 'red' ? `${packageName} · ${quantity.format(entry.requestedQuantity)} kontör talebi`
        : `${packageName} paketi`;
    const amount = entry.amount > 0 ? `+${quantity.format(entry.amount)}` : '—';
    const amountClass = entry.amount > 0 ? 'credit-history__amount--positive' : '';
    return `<tr>
      <td>${dateFormat.format(new Date(entry.createdAt))}</td>
      <td><strong>${escapeHtml(entry.name)}</strong>${entry.email && entry.email !== entry.name ? `<small>${escapeHtml(entry.email)}</small>` : ''}</td>
      <td><span class="chip ${chips[entry.type] || ''}">${labels[entry.type] || ''}</span></td>
      <td>${escapeHtml(detail)}</td>
      <td class="credit-history__amount ${amountClass}">${amount}</td>
    </tr>`;
  }

  async function load({ append = false, packages = [] } = {}) {
    const current = ++requestNumber;
    const before = append ? nextBefore : null;
    const params = new URLSearchParams();
    if (userFilter.value) params.set('kullaniciId', userFilter.value);
    params.set('tur', typeFilter.value || 'paket');
    if (startFilter.value) params.set('baslangic', startFilter.value);
    if (endFilter.value) params.set('bitis', endFilter.value);
    if (before) params.set('onceki', before);
    if (!append) {
      rows.replaceChildren();
      table.hidden = true;
      nextBefore = null;
    }
    more.hidden = true;
    if (startFilter.value && endFilter.value && startFilter.value > endFilter.value) {
      status.textContent = 'Başlangıç tarihi bitiş tarihinden sonra olamaz.';
      return;
    }
    status.textContent = 'Kontör geçmişi yükleniyor…';
    try {
      const history = await api(`/api/kontor/gecmis?${params}`);
      if (current !== requestNumber) return;
      const packageNames = new Map(packages.map((pack) => [pack.code, pack.name]));
      rows.insertAdjacentHTML('beforeend', history.entries.map((entry) => rowMarkup(entry, packageNames)).join(''));
      nextBefore = history.nextBefore;
      table.hidden = !rows.children.length;
      more.hidden = !nextBefore;
      status.textContent = rows.children.length ? '' : 'Filtreye uygun geçmiş kontör işlemi yok.';
    } catch (error) {
      if (current !== requestNumber) return;
      status.textContent = error.message || 'Kontör geçmişi alınamadı.';
      more.hidden = !nextBefore;
    }
  }

  let packages = [];
  const filters = [userFilter, typeFilter, startFilter, endFilter];
  filters.forEach((filter) => filter.addEventListener('change', () => { void load({ packages }); }));
  clearFilters.addEventListener('click', () => {
    filters.forEach((filter) => { filter.value = ''; });
    void load({ packages });
  });
  more.addEventListener('click', () => { if (nextBefore && !more.hidden) void load({ append: true, packages }); });
  return async (availablePackages) => {
    packages = availablePackages;
    try {
      await loadUsers();
    } catch (error) {
      status.textContent = error.message || 'Kullanıcı listesi alınamadı.';
      return;
    }
    await load({ packages });
  };
}

export function bindCreditSection(isAdmin) {
  const section = document.querySelector(isAdmin ? '#kontor-talepleri' : '#kontorlerim');
  const balance = section.querySelector('#creditBalance');
  const status = section.querySelector(isAdmin ? '#creditRequestsStatus' : '#creditStatus');
  const packages = section.querySelector('#creditPackages');
  const pendingHint = section.querySelector('#creditPendingHint');
  const requests = section.querySelector('#creditRequests');
  const movements = section.querySelector('#creditMovements');
  const pending = section.querySelector('#creditPending');
  const loadHistory = isAdmin ? bindCreditHistory(section) : null;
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
    if (loadHistory) await loadHistory(account.packages);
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

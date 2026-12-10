import { api, escapeHtml } from './common.js';

const quantity = new Intl.NumberFormat('tr-TR');
const statusLabel = { bekliyor: 'Onay bekliyor', onaylandi: 'Onaylandı', reddedildi: 'Reddedildi' };
const dateFormat = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
const empty = (message) => `<li class="u-muted">${message}</li>`;

export function bindCreditSection(user) {
  const section = document.querySelector('#kontorlerim');
  const balance = section.querySelector('#creditBalance');
  const status = section.querySelector('#creditStatus');
  const packages = section.querySelector('#creditPackages');
  const requests = section.querySelector('#creditRequests');
  const movements = section.querySelector('#creditMovements');
  const admin = section.querySelector('#creditAdmin');
  const pending = section.querySelector('#creditPending');
  let account;
  let busy = false;

  function render() {
    const packageNames = new Map(account.packages.map((pack) => [pack.code, pack.name]));
    const awaiting = account.requests.some((request) => request.status === 'bekliyor');
    const mayRequest = user.roleCode !== 'goruntuleme' && !awaiting;
    balance.textContent = quantity.format(account.balance);
    balance.classList.toggle('account-credits__negative', account.balance < 0);
    packages.innerHTML = account.packages.map((pack) => `<div class="account-credits__package">
      <h4>${escapeHtml(pack.name)}</h4><p><strong>${quantity.format(pack.quantity)}</strong> kontör</p>
      <button class="btn btn--primary" type="button" data-credit-package="${escapeHtml(pack.code)}"
        aria-label="${escapeHtml(pack.name)} paketini talep et" ${mayRequest ? '' : 'disabled'}>${awaiting ? 'Onay bekleniyor' : 'Paket talep et'}</button>
    </div>`).join('');
    requests.innerHTML = account.requests.map((request) => `<li class="account-credits__row">
      <div><strong>${escapeHtml(packageNames.get(request.code) || request.code)}</strong><small>${dateFormat.format(new Date(request.createdAt))}</small></div>
      <span>${quantity.format(request.quantity)} kontör</span><span class="chip ${request.status === 'bekliyor' ? 'chip--warn' : ''}">${statusLabel[request.status]}</span>
    </li>`).join('') || empty('Henüz paket talebiniz yok.');
    movements.innerHTML = account.movements.map((movement) => `<li class="account-credits__row">
      <div><strong>${escapeHtml(movement.documentNumber || movement.localNumber || packageNames.get(movement.packageCode) || 'Paket yüklemesi')}</strong>
        <small>${dateFormat.format(new Date(movement.date))}</small></div>
      <strong>${movement.delta > 0 ? '+' : ''}${quantity.format(movement.delta)} kontör</strong>
    </li>`).join('') || empty('Henüz kontör hareketiniz yok.');
    admin.hidden = !account.pending;
    pending.innerHTML = (account.pending || []).map((request) => `<li class="account-credits__row">
      <div><strong>${escapeHtml(request.email)}</strong><small>${escapeHtml(packageNames.get(request.code) || request.code)} · ${quantity.format(request.quantity)} kontör</small></div>
      <div class="account-credits__actions">
        <button class="btn btn--primary" type="button" data-credit-request="${escapeHtml(request.id)}" data-credit-decision="onay">Onayla</button>
        <button class="btn" type="button" data-credit-request="${escapeHtml(request.id)}" data-credit-decision="red">Reddet</button>
      </div>
    </li>`).join('') || empty('Bekleyen talep yok.');
  }

  async function load() {
    account = await api('/api/kontor?detay=1');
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
    section.querySelectorAll('button').forEach((control) => { control.disabled = true; });
    let saved = false;
    try {
      await api(path, { method: 'POST', body: JSON.stringify(body) });
      saved = true;
      await load();
      status.textContent = message;
    } catch (error) {
      status.textContent = saved ? `${message} Güncel bakiyeyi görmek için bölümü yeniden açın.` : error.message;
      if (!saved && account) render();
    } finally {
      busy = false;
    }
  });

  async function refresh() {
    if (busy) return;
    busy = true;
    status.textContent = 'Kontörler yükleniyor…';
    try {
      await load();
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
    }
  }

  window.addEventListener('pageshow', (event) => { if (event.persisted && !section.hidden) void refresh(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !section.hidden) void refresh();
  });
  return refresh;
}

// Yönetici ekranındaki pilot başvurularını ve davet işlemlerini yönetir.
import { api, escapeHtml } from './common.js';

const endpoint = '/api/yonetim/basvurular';
const labels = { new: 'Yeni', invited: 'Davet oluşturuldu', expired: 'Süresi doldu', activated: 'Hesap açıldı' };
const dateTime = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short' });

export function bindPilotAdmin(openAccountForm) {
  const list = document.querySelector('#pilotApplications');
  const status = document.querySelector('#pilotAdminStatus');
  const panel = document.querySelector('#pilotInvitePanel');
  const link = document.querySelector('#pilotInviteLink');
  const copyStatus = document.querySelector('#pilotCopyStatus');
  const refresh = document.querySelector('#refreshPilot');
  const pager = document.querySelector('#pilotPages');
  const previous = document.querySelector('#previousPilot');
  const next = document.querySelector('#nextPilot');
  let applications = [];
  let cursors = [null];
  let nextCursor = null;
  let activeInvite = null;
  let busy = false;

  function clearInvite() {
    panel.hidden = true;
    link.value = '';
    copyStatus.textContent = '';
    activeInvite = null;
  }

  function updateControls() {
    refresh.disabled = busy;
    pager.hidden = cursors.length < 2 && !nextCursor;
    previous.disabled = busy || cursors.length < 2;
    next.disabled = busy || !nextCursor;
    list.querySelectorAll('button').forEach((button) => { button.disabled = busy; });
  }

  async function loadPage(pageCursors) {
    const before = pageCursors.at(-1);
    const result = await api(before ? `${endpoint}?onceki=${encodeURIComponent(before)}` : endpoint);
    applications = result.applications;
    const linkedApplication = applications.find(({ id }) => id === activeInvite?.id);
    if (linkedApplication && (linkedApplication.status !== 'invited' || linkedApplication.expiresAt !== activeInvite.expiresAt)) {
      clearInvite();
    }
    nextCursor = result.nextBefore;
    cursors = pageCursors;
    list.innerHTML = applications.map((application) => {
      const { id, name, firm, email, status: state, createdAt, expiresAt } = application;
      return `<li class="account-pilot__row">
        <div class="account-pilot__person"><strong>${escapeHtml(name)}</strong><span>${escapeHtml(firm)}</span>
          <span>${escapeHtml(email)}</span><small>${dateTime.format(new Date(createdAt))}</small></div>
        <div class="account-pilot__decision">
          <span class="account-pilot__state" data-state="${escapeHtml(state)}">${escapeHtml(labels[state])}</span>
          ${state === 'invited' ? `<small>Son kullanım ${dateTime.format(new Date(expiresAt))}</small>` : ''}
          ${state === 'activated' ? '' : `<div class="account-pilot__actions">
            <button type="button" class="btn btn--ghost" data-pilot-action="create" data-id="${escapeHtml(id)}">Hesap Aç</button>
            <button type="button" class="btn btn--ghost" data-pilot-action="issue" data-id="${escapeHtml(id)}">${state === 'invited' ? 'Yeni Bağlantı' : 'Davet Oluştur'}</button>
            ${state === 'invited' ? `<button type="button" class="btn btn--ghost" data-pilot-action="revoke" data-id="${escapeHtml(id)}">İptal Et</button>` : ''}
          </div>`}
        </div>
      </li>`;
    }).join('');
    status.textContent = applications.length ? '' : 'Henüz pilot başvurusu yok.';
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    updateControls();
    status.textContent = 'Yükleniyor…';
    try {
      await action();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      updateControls();
    }
  }

  const load = () => run(() => loadPage(cursors));
  refresh.addEventListener('click', load);
  previous.addEventListener('click', () => { void run(() => loadPage(cursors.slice(0, -1))); });
  next.addEventListener('click', () => { if (nextCursor) void run(() => loadPage([...cursors, nextCursor])); });
  list.addEventListener('click', (event) => {
    const button = event.target.closest('[data-pilot-action]');
    if (!button || busy) return;
    const application = applications.find(({ id }) => id === button.dataset.id);
    if (!application) return;
    if (button.dataset.pilotAction === 'create') {
      openAccountForm(application);
      return;
    }
    const revoking = button.dataset.pilotAction === 'revoke';
    if (application.status === 'invited' && !window.confirm(revoking
      ? 'Mevcut davet bağlantısı geçersiz olacak. İptal edilsin mi?'
      : 'Yeni bağlantı mevcut daveti geçersiz kılar. Devam edilsin mi?')) return;
    void run(async () => {
      const result = await api(`${endpoint}/${application.id}/davet`, { method: revoking ? 'DELETE' : 'POST' });
      if (!revoking) {
        activeInvite = { id: application.id, expiresAt: result.expiresAt };
        link.value = new URL(result.invitePath, location.origin).href;
        document.querySelector('#pilotInviteRecipient').textContent =
          `${application.email} · Son kullanım ${dateTime.format(new Date(result.expiresAt))}`;
        copyStatus.textContent = '';
        panel.hidden = false;
        link.focus();
        link.select();
      } else if (activeInvite?.id === application.id) {
        clearInvite();
      }
      await loadPage(cursors);
      status.textContent = revoking ? 'Davet iptal edildi.' : 'Davet bağlantısı oluşturuldu.';
    });
  });
  document.querySelector('#copyPilotInvite').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link.value);
      copyStatus.textContent = 'Bağlantı kopyalandı.';
    } catch {
      link.focus();
      link.select();
      copyStatus.textContent = 'Bağlantı seçildi. Klavyenizden kopyalayabilirsiniz.';
    }
  });
  return load;
}

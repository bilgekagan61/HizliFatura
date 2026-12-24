// Kullanıcı ve yönetici destek ekranlarının listeleme, talep ve yanıt işlemlerini yürütür.
import { api, escapeHtml } from './common.js';

const endpoint = '/api/destek-talepleri';
const dates = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short' });

export function bindSupportSection(isAdmin) {
  const section = document.querySelector('#destek-talepleri');
  const createPanel = section.querySelector('#supportCreatePanel');
  const createForm = section.querySelector('#supportCreateForm');
  const filter = section.querySelector('#supportStatusFilter');
  const feedback = section.querySelector('#supportFeedback');
  const list = section.querySelector('#supportTickets');
  const more = section.querySelector('#moreSupportTickets');
  let nextBefore = null;
  let requestNumber = 0;
  let submission;
  const visibleIds = new Set();

  createPanel.hidden = isAdmin;
  if (isAdmin) {
    section.querySelector('#supportHeading').textContent = 'Destek Talepleri';
    filter.value = 'acik';
  }

  function ticketMarkup(ticket, open) {
    const answered = Boolean(ticket.answeredAt);
    const name = ticket.requesterName || ticket.requesterEmail || 'Kullanıcı';
    const sender = isAdmin
      ? `<small>${escapeHtml(name)}${ticket.requesterEmail && ticket.requesterEmail !== name ? ` · ${escapeHtml(ticket.requesterEmail)}` : ''}</small>`
      : '';
    const reply = answered
      ? `<div class="account-support__answer">
          <strong>Yönetici yanıtı</strong> <small>${dates.format(new Date(ticket.answeredAt))}</small>
          <p>${escapeHtml(ticket.answer)}</p>
        </div>`
      : isAdmin ? `<form class="account-form account-form--stack" data-support-answer="${escapeHtml(ticket.id)}">
          <label><span>Yanıt</span><textarea name="answer" rows="3" minlength="2" maxlength="4000" required></textarea></label>
          <div class="account-form__actions"><button class="btn btn--primary" type="submit">Yanıt gönder</button></div>
        </form>` : '';
    return `<li>
      <details class="account-disclosure account-support__ticket" ${open ? 'open' : ''}>
        <summary>
          <span>${escapeHtml(ticket.subject)}</span>
          <span class="chip ${answered ? 'chip--ok' : 'chip--warn'}">${answered ? 'Yanıtlandı' : 'Açık'}</span>
        </summary>
        <div class="account-support__body">
          <div class="account-support__meta">${sender}<time datetime="${escapeHtml(ticket.createdAt)}">${dates.format(new Date(ticket.createdAt))}</time></div>
          <p>${escapeHtml(ticket.message)}</p>
          ${reply}
        </div>
      </details>
    </li>`;
  }

  async function refresh({ before = null, followLink = true } = {}) {
    const current = ++requestNumber;
    const filters = new URLSearchParams();
    if (filter.value) filters.set('durum', filter.value);
    if (before) filters.set('onceki', before);
    const linkedId = !before && followLink ? new URLSearchParams(location.search).get('talep') : null;
    const selected = /^[1-9]\d{0,18}$/.test(linkedId ?? '') ? linkedId : null;
    more.disabled = true;
    feedback.textContent = 'Talepler yükleniyor…';
    try {
      const { tickets, nextBefore: next } = await api(`${endpoint}?${filters}`);
      let notice = '';
      if (selected && !tickets.some(({ id }) => id === selected)) {
        try {
          const { ticket } = await api(`${endpoint}/${encodeURIComponent(selected)}`);
          tickets.unshift(ticket);
        } catch (error) {
          notice = error.message;
        }
      }
      if (current !== requestNumber) return;
      if (!before) {
        list.replaceChildren();
        visibleIds.clear();
      }
      const fresh = tickets.filter(({ id }) => !visibleIds.has(id));
      if (tickets.length) {
        list.insertAdjacentHTML('beforeend', fresh.map((ticket) => ticketMarkup(ticket, ticket.id === selected)).join(''));
        fresh.forEach(({ id }) => visibleIds.add(id));
      } else if (!before) {
        list.innerHTML = '<li class="u-muted">Bu görünümde destek talebi yok.</li>';
      }
      nextBefore = next;
      more.hidden = !next;
      feedback.textContent = notice;
    } catch (error) {
      if (current === requestNumber) feedback.textContent = error.message;
    } finally {
      if (current === requestNumber) more.disabled = false;
    }
  }

  createForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = createForm.querySelector('button');
    if (isAdmin || button.disabled) return;
    const subject = createForm.elements.namedItem('subject').value.trim();
    const message = createForm.elements.namedItem('message').value.trim();
    if (submission?.subject !== subject || submission?.message !== message) {
      submission = { subject, message, requestKey: crypto.randomUUID() };
    }
    button.disabled = true;
    feedback.textContent = 'Talep gönderiliyor…';
    try {
      await api(endpoint, { method: 'POST', body: JSON.stringify(submission) });
      createForm.reset();
      createPanel.open = false;
      submission = null;
      filter.value = '';
      await refresh({ followLink: false });
      feedback.textContent = 'Destek talebiniz alındı.';
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  list.addEventListener('submit', async (event) => {
    const form = event.target.closest('[data-support-answer]');
    if (!isAdmin || !form) return;
    event.preventDefault();
    const button = form.querySelector('button');
    if (button.disabled) return;
    const answer = form.elements.namedItem('answer').value.trim();
    button.disabled = true;
    feedback.textContent = 'Yanıt gönderiliyor…';
    try {
      const id = encodeURIComponent(form.dataset.supportAnswer);
      await api(`${endpoint}/${id}/yanit`, { method: 'POST', body: JSON.stringify({ answer }) });
      await refresh();
      feedback.textContent = 'Yanıt gönderildi.';
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  filter.addEventListener('change', () => { void refresh({ followLink: false }); });
  section.querySelector('#refreshSupport').addEventListener('click', () => { void refresh(); });
  more.addEventListener('click', () => { if (nextBefore) void refresh({ before: nextBefore }); });
  return refresh;
}

// Tanıtım sayfasının menülerini ve pilot başvuru formunu yönetir.
import { cleanName, cleanEmail, nameError, emailError } from './account-validation.js';
import { api, paintIcons } from './common.js';

paintIcons();
const nav = document.querySelector('#siteNav');
const menuToggle = document.querySelector('.site-nav__toggle');
const groups = nav.querySelectorAll('details');

function closeNavigation() {
  for (const group of groups) group.open = false;
  menuToggle.setAttribute('aria-expanded', 'false');
}

menuToggle.addEventListener('click', () => {
  if (menuToggle.getAttribute('aria-expanded') === 'true') closeNavigation();
  else menuToggle.setAttribute('aria-expanded', 'true');
});
nav.addEventListener('click', (event) => {
  if (event.target.closest('a')) closeNavigation();
});
document.addEventListener('click', (event) => {
  if (!nav.contains(event.target) && !menuToggle.contains(event.target)) closeNavigation();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  const activeGroup = [...groups].find((group) => group.open);
  const mobileOpen = menuToggle.getAttribute('aria-expanded') === 'true';
  if (!activeGroup && !mobileOpen) return;
  closeNavigation();
  if (mobileOpen) menuToggle.focus();
  else activeGroup.querySelector('summary').focus();
});

const previews = document.querySelectorAll('[data-preview]');
for (const button of previews) {
  button.addEventListener('click', () => {
    for (const preview of previews) preview.setAttribute('aria-pressed', String(preview === button));
    document.querySelectorAll('[data-preview-panel]').forEach((panel) => {
      panel.hidden = panel.id !== button.dataset.preview;
    });
  });
}

const form = document.querySelector('#pilotForm');
const status = document.querySelector('#pilotStatus');
const submit = form?.querySelector('button[type="submit"]');
form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  const data = Object.fromEntries(new FormData(form));
  const error = nameError(data.name) || nameError(data.firm, true) || emailError(data.email);
  if (error) {
    status.classList.add('is-error');
    status.textContent = error;
    return;
  }
  submit.disabled = true;
  status.classList.remove('is-error');
  status.textContent = 'Başvuru gönderiliyor…';
  try {
    await api('/api/pilot-basvurular', {
      method: 'POST',
      body: JSON.stringify({ name: cleanName(data.name), firm: cleanName(data.firm), email: cleanEmail(data.email) }),
    });
    form.reset();
    status.textContent = 'Başvurunuz alındı ve yönetici incelemesine iletildi.';
  } catch (error) {
    status.classList.add('is-error');
    status.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

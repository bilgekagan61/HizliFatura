// Davet bağlantısını doğrular ve yeni kullanıcının parola belirlemesini sağlar.
import { newPasswordError } from './account-validation.js';
import { api, paintIcons } from './common.js';
import { bindPasswordFields } from './password-fields.js';

const token = new URLSearchParams(location.hash.slice(1)).get('token') || '';
if (location.hash || location.search) history.replaceState(null, '', location.pathname);

const form = document.querySelector('#inviteForm');
bindPasswordFields(form);
paintIcons();
const status = document.querySelector('#inviteStatus');
const submit = form.querySelector('button[type="submit"]');
const password = form.elements.password;
const confirmation = form.elements.confirmation;

if (!token) {
  status.textContent = 'E-postanızdaki davet bağlantısını açın.';
} else {
  try {
    const invite = await api('/api/davetler/kontrol', {
      method: 'POST', body: JSON.stringify({ token }),
    });
    document.querySelector('#inviteEmail').value = invite.email;
    document.querySelector('#inviteFields').hidden = false;
    submit.hidden = false;
    submit.disabled = false;
    status.textContent = '';
  } catch (error) {
    status.textContent = error.message;
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  const error = newPasswordError(password.value);
  if (error) {
    status.textContent = error;
    password.focus();
    return;
  }
  if (password.value !== confirmation.value) {
    status.textContent = 'Parolalar eşleşmiyor.';
    confirmation.focus();
    return;
  }
  submit.disabled = true;
  status.textContent = 'Hesap açılıyor…';
  try {
    await api('/api/davetler/kabul', {
      method: 'POST', body: JSON.stringify({ token, password: password.value }),
    });
  } catch (error) {
    status.textContent = error.message;
    submit.disabled = false;
    return;
  }
  form.reset();
  location.replace('/login.html?davet=1');
});

// Parola sıfırlama belirtecini işler ve yeni parolayı sunucuya gönderir.
import { newPasswordError } from './account-validation.js';
import { api, paintIcons } from "./common.js";
import { bindPasswordFields } from './password-fields.js';

const form = document.querySelector("#resetForm");
bindPasswordFields(form);
paintIcons();
const submit = form.querySelector('button[type="submit"]');
const status = document.querySelector("#resetStatus");
const token = new URLSearchParams(location.hash.slice(1)).get('token') || '';
// Sıfırlama belirtecini okur okumaz adres çubuğundan ve tarayıcı geçmişinden kaldır.
if (location.hash || location.search) history.replaceState(null, '', location.pathname);

if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
  status.textContent = "Sıfırlama bağlantısı geçersiz veya süresi dolmuş.";
  submit.disabled = true;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  const password = document.querySelector("#newPassword").value;
  const confirm = document.querySelector("#confirmPassword").value;
  const error = newPasswordError(password);
  if (error) {
    status.textContent = error;
    status.classList.remove("is-ok");
    return;
  }
  if (password !== confirm) {
    status.textContent = "Parolalar aynı değil.";
    status.classList.remove("is-ok");
    return;
  }
  submit.disabled = true;
  status.textContent = "Parola kaydediliyor…";
  try {
    await api("/api/oturum/sifre-sifirla", {
      method: "POST",
      body: JSON.stringify({ token, newPassword: password }),
    });
    form.reset();
    location.replace('login.html?parola=1');
  } catch (error) {
    submit.disabled = false;
    status.textContent = error instanceof Error ? error.message : "Parola sıfırlanamadı.";
    status.classList.remove("is-ok");
  }
});

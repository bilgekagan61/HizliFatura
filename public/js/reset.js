// Parola sıfırlama belirtecini işler ve yeni parolayı sunucuya gönderir.
import { newPasswordError } from './account-validation.js';
import { api } from "./common.js";

const form = document.querySelector("#resetForm");
const status = document.querySelector("#resetStatus");
const token = new URLSearchParams(location.hash.slice(1)).get('token') || '';
// Sıfırlama belirtecini okur okumaz adres çubuğundan ve tarayıcı geçmişinden kaldır.
if (location.hash || location.search) history.replaceState(null, '', location.pathname);

if (!token) {
  status.textContent = "Sıfırlama bağlantısı geçersiz veya süresi dolmuş.";
  form.querySelector("button[type='submit']").disabled = true;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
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
  status.textContent = "";
  try {
    await api("/api/oturum/sifre-sifirla", {
      method: "POST",
      body: JSON.stringify({ token, newPassword: password }),
    });
    status.textContent = "Parola güncellendi. Giriş ekranından devam edebilirsiniz.";
    status.classList.add("is-ok");
    form.querySelector("button[type='submit']").disabled = true;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Parola sıfırlanamadı.";
    status.classList.remove("is-ok");
  }
});

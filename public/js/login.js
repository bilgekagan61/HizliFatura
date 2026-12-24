// Kullanıcı girişini, parola görünürlüğünü ve parola sıfırlama yardımını yönetir.
import { emailError } from './account-validation.js';
import { api, paintIcons, redirectIfSignedIn } from "./common.js";

const inviteAccepted = new URLSearchParams(location.search).get('davet') === '1';
if (!inviteAccepted) await redirectIfSignedIn();
paintIcons();

const form = document.querySelector("#loginForm");
const status = document.querySelector("#loginStatus");
const password = document.querySelector("#loginPassword");
const toggle = document.querySelector("#togglePasswordBtn");
if (inviteAccepted) {
  status.textContent = "Hesabınız açıldı. E-posta ve parolanızla giriş yapın.";
  status.classList.add("is-ok");
}

toggle?.addEventListener("click", () => {
  const showing = password.type === "text";
  password.type = showing ? "password" : "text";
  toggle.title = showing ? "Parolayı göster" : "Parolayı gizle";
  const icon = toggle.querySelector("i");
  if (icon) icon.dataset.lucide = showing ? "eye" : "eye-off";
  paintIcons();
});

document.querySelector(".login__forgot")?.addEventListener("click", async () => {
  const email = document.querySelector("#loginEmail").value.trim();
  const error = emailError(email);
  if (error) {
    status.textContent = error;
    status.classList.remove("is-ok");
    return;
  }
  status.textContent = "";
  status.classList.remove("is-ok");
  try {
    const result = await api("/api/oturum/sifre-unuttum", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
    status.textContent = result.message || "";
    status.classList.add("is-ok");
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Sıfırlama isteği tamamlanamadı.";
  }
});

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = document.querySelector("#loginEmail").value.trim();
  const secret = password.value;
  const error = emailError(email);
  if (error || secret.length < 8 || secret.length > 1024) {
    status.classList.remove("is-ok");
    status.textContent = error || "Parola 8 ile 1024 karakter arasında olmalıdır.";
    return;
  }
  status.textContent = "";
  status.classList.remove("is-ok");
  try {
    const { user } = await api("/api/oturum", {
      method: "POST",
      body: JSON.stringify({
        email,
        password: secret,
        remember: document.querySelector("#rememberLogin").checked,
      }),
    });
    location.replace(inviteAccepted && !user.onboardingPending ? "firms.html" : "home.html");
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Giriş tamamlanamadı.";
  }
});

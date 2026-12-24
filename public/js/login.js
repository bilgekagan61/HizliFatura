// Kullanıcı girişini, parola görünürlüğünü ve parola sıfırlama yardımını yönetir.
import { emailError } from './account-validation.js';
import { bindPasswordFields } from './password-fields.js';
import { api, paintIcons, redirectIfSignedIn } from "./common.js";

const inviteAccepted = new URLSearchParams(location.search).get('davet') === '1';
if (!inviteAccepted) await redirectIfSignedIn();
paintIcons();

const form = document.querySelector("#loginForm");
const status = document.querySelector("#loginStatus");
const password = document.querySelector("#loginPassword");
bindPasswordFields(form);
if (inviteAccepted || new URLSearchParams(location.search).get('parola') === '1') {
  status.textContent = inviteAccepted ? "Hesabınız açıldı. E-posta ve parolanızla giriş yapın." : "Parolanız güncellendi. Yeni parolanızla giriş yapabilirsiniz.";
  status.classList.add("is-ok");
  history.replaceState(null, '', location.pathname);
}

const forgot = document.querySelector(".login__forgot");
forgot.addEventListener("click", async () => {
  if (forgot.disabled) return;
  const email = document.querySelector("#loginEmail").value.trim();
  const error = emailError(email);
  if (error) {
    status.textContent = "Geçerli bir e-posta adresi giriniz.";
    status.classList.remove("is-ok");
    return;
  }
  forgot.disabled = true;
  status.textContent = "Talebiniz iletiliyor…";
  status.classList.remove("is-ok");
  try {
    const result = await api("/api/oturum/sifre-unuttum", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
    status.textContent = result.message || "";
    status.classList.toggle("is-ok", result.delivery === "email");
    setTimeout(() => { forgot.disabled = false; }, 10000);
  } catch (error) {
    forgot.disabled = false;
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

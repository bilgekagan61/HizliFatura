import { api, paintIcons, redirectIfSignedIn } from "./common.js";

await redirectIfSignedIn();
paintIcons();

const form = document.querySelector("#loginForm");
const status = document.querySelector("#loginStatus");
const password = document.querySelector("#loginPassword");
const toggle = document.querySelector("#togglePasswordBtn");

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
  const linkWrap = document.querySelector("#loginResetLink");
  if (!email) {
    status.textContent = "E-posta girin.";
    status.classList.remove("is-ok");
    if (linkWrap) linkWrap.hidden = true;
    return;
  }
  status.textContent = "";
  status.classList.remove("is-ok");
  if (linkWrap) linkWrap.hidden = true;
  try {
    const result = await api("/api/oturum/sifre-unuttum", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
    status.textContent = result.message || "";
    status.classList.add("is-ok");
    if (linkWrap && result.resetUrl) {
      linkWrap.hidden = false;
      linkWrap.replaceChildren();
      const link = document.createElement("a");
      link.href = result.resetUrl;
      link.textContent = "Sıfırlama bağlantısını aç";
      linkWrap.append(link);
    }
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Sıfırlama isteği tamamlanamadı.";
  }
});

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = document.querySelector("#loginEmail").value.trim();
  const secret = password.value;
  if (!email || secret.length < 8) {
    status.textContent = "E-posta ve en az 8 karakterli parola girin.";
    return;
  }
  status.textContent = "";
  try {
    await api("/api/oturum", {
      method: "POST",
      body: JSON.stringify({
        email,
        password: secret,
        remember: document.querySelector("#rememberLogin").checked,
      }),
    });
    location.replace("home.html");
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Giriş tamamlanamadı.";
  }
});

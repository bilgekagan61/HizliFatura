import { api } from "./common.js";

const form = document.querySelector("#resetForm");
const status = document.querySelector("#resetStatus");
const token = new URLSearchParams(location.search).get("token") || "";

if (!token) {
  status.textContent = "Sıfırlama bağlantısı geçersiz veya süresi dolmuş.";
  form.querySelector("button[type='submit']").disabled = true;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const password = document.querySelector("#newPassword").value;
  const confirm = document.querySelector("#confirmPassword").value;
  if (password.length < 8) {
    status.textContent = "Yeni parola en az 8 karakter olmalıdır.";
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

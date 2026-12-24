// CSV çıktısına yazılan değerleri güvenli biçimde kaçış karakterleriyle düzenler.
export function csvEscape(value) {
  const text = String(value ?? '');
  const safe = /^[\s\u0000-\u001f]*[=+@-]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

// Hesap adı, e-posta ve parola alanlarının ortak doğrulama kurallarını içerir.
export function cleanName(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

export function nameError(value, firm = false) {
  const length = cleanName(value).length;
  if (firm) return length >= 2 && length <= 160 ? '' : 'Firma adı 2 ile 160 karakter arasında olmalıdır.';
  return length >= 2 && length <= 120 ? '' : 'Ad soyad 2 ile 120 karakter arasında olmalıdır.';
}

export function cleanEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function emailError(value) {
  const email = cleanEmail(value);
  const [local, domain, extra] = email.split('@');
  const valid = email.length <= 254 && extra === undefined &&
    /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) &&
    !local.startsWith('.') && !local.endsWith('.') && !local.includes('..') &&
    domain?.includes('.') && domain.split('.').every(part =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part));
  return valid ? '' : 'Geçerli bir e-posta adresi girin.';
}

// Yeni parolanın uzunluk ve boşluk kurallarını denetler.
export function newPasswordError(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 1024) {
    return 'Yeni parola 8 ile 1024 karakter arasında olmalıdır.';
  }
  return value.trim() ? '' : 'Yeni parola yalnızca boşluklardan oluşamaz.';
}

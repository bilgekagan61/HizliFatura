// İstek kaynağı doğrulaması, HTTP hataları ve deneme sınırlandırmasını sağlar.
export function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

export function allowedOrigins() {
  if (process.env.APP_ORIGIN) {
    const url = new URL(process.env.APP_ORIGIN);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== process.env.APP_ORIGIN) {
      throw new Error('APP_ORIGIN yalnızca uygulamanın http(s) adresini içermelidir.');
    }
    return [url.origin];
  }
  const port = Number(process.env.PORT || 8787);
  return [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
}

// Sunucu adresi ve yazma isteğinin kaynağını doğrulayarak izinsiz istekleri reddeder.
export function validateApiRequest(request) {
  const origins = allowedOrigins();
  // Sabit sunucu adresleri listesi, yerel sunucuya yönelik DNS yeniden bağlama saldırılarını da önler.
  if (!origins.some((origin) => new URL(origin).host === request.headers.host)) {
    throw httpError(403, 'Bu sunucu adresine izin verilmiyor.');
  }
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
  if (request.headers['x-hf-request'] !== '1'
      || (request.headers.origin && !origins.includes(request.headers.origin))
      || ['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])) {
    throw httpError(403, 'İsteğin kaynağı doğrulanamadı.');
  }
}

// Belirli zaman aralığındaki deneme sayısını anahtar bazında sınırlar.
export function createRateLimiter({ limit = 8, windowMs = 600_000, maxKeys = 10_000, now = Date.now } = {}) {
  const attempts = new Map();
  return (key) => {
    const timestamp = now();
    for (const [storedKey, entry] of attempts) {
      if (entry.expiresAt <= timestamp) attempts.delete(storedKey);
    }
    let entry = attempts.get(key);
    if (!entry) {
      if (attempts.size >= maxKeys) return false;
      entry = { count: 0, expiresAt: timestamp + windowMs };
      attempts.set(key, entry);
    }
    if (entry.count >= limit) return false;
    entry.count += 1;
    return true;
  };
}

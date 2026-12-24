// JSON isteklerini okur, HTTP yanıtlarını ve güvenlik başlıklarını oluşturur.
import { httpError } from './security.mjs';

// Tarayıcıda kaynak yükleme, çerçeveleme ve içerik türü gibi güvenlik kurallarını belirler.
export function securityHeaders(contentType) {
  return {
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    "Content-Type": contentType,
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    ...(process.env.APP_ORIGIN?.startsWith('https://') ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
  };
}

// HTTP durum koduyla JSON yanıtı gönderir, sunucu hata ayrıntılarını gizler.
export function sendJson(response, statusCode, payload, extraHeaders = {}, { publicError } = {}) {
  if (statusCode >= 500 && payload?.error) payload = { error: publicError || 'İşlem tamamlanamadı. Lütfen tekrar deneyin.' };
  response.writeHead(statusCode, { ...securityHeaders("application/json; charset=utf-8"), ...extraHeaders });
  response.end(JSON.stringify(payload));
}

// İçerik türü, boyut sınırı ve JSON nesnesi biçimini doğrulayarak istek gövdesini okur.
export function readJson(request, { maxBytes = 5_000_000 } = {}) {
  return new Promise((resolveBody, reject) => {
    if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      request.resume();
      reject(httpError(415, 'İstek application/json biçiminde olmalıdır.'));
      return;
    }
    let chunks = [];
    let size = 0;
    let failed = false;
    const fail = (error) => {
      failed = true;
      chunks = [];
      reject(error);
    };
    request.on("data", (chunk) => {
      if (failed) return;
      size += Buffer.byteLength(chunk);
      if (size > maxBytes) {
        fail(httpError(413, 'İstek boyutu çok büyük.'));
        return;
      }
      chunks.push(Buffer.from(chunk));
    });
    request.on("end", () => {
      if (failed) return;
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
        resolveBody(body);
      } catch {
        fail(httpError(400, 'Geçersiz JSON nesnesi.'));
      }
    });
    request.on('aborted', () => fail(httpError(400, 'İstek yarıda kesildi.')));
    request.on("error", fail);
  });
}

import { httpError } from './security.mjs';

export function securityHeaders(contentType) {
  return {
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data: https://*.googleusercontent.com; connect-src 'self' https://sheets.googleapis.com; frame-src https://accounts.google.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    "Content-Type": contentType,
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  };
}

export function sendJson(response, statusCode, payload, extraHeaders = {}) {
  if (statusCode >= 500 && payload?.error) payload = { error: 'İşlem tamamlanamadı. Lütfen tekrar deneyin.' };
  response.writeHead(statusCode, { ...securityHeaders("application/json; charset=utf-8"), ...extraHeaders });
  response.end(JSON.stringify(payload));
}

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
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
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

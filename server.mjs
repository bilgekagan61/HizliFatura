import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { existsSync, mkdirSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createFaturaClient } from "fatura";
import { toGibPortalInvoice, validateGibDraft } from "./gib-adapter.mjs";
import { createVerifiedGibDraft } from "./gib-portal.mjs";

const host = "127.0.0.1";
const port = Number(process.env.PORT || 8787);
const root = resolve(process.cwd());
const dataDirectory = join(root, "data");

if (existsSync(join(root, ".env")) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(join(root, ".env"));
}

const gibEnvironment = process.env.GIB_PORTAL_ENV === "PROD" ? "PROD" : "TEST";
const gibProductionEnabled = process.env.GIB_ENABLE_PRODUCTION === "true";
const googleOAuthClientId = String(process.env.GOOGLE_OAUTH_CLIENT_ID || "").trim();
const gibAttemptTimestamps = [];
const gibTestBaseUrl = "https://earsivportaltest.efatura.gov.tr";
const gibTestSessions = new Map();
const gibTestSessionTtlMs = 5 * 60 * 1000;
const staticFiles = new Map([
  ["/", join(root, "index.html")],
  ["/index.html", join(root, "index.html")],
  ["/app.js", join(root, "app.js")],
  ["/sheet-mapper.mjs", join(root, "sheet-mapper.mjs")],
  ["/styles.css", join(root, "styles.css")],
  ["/vendor/html2pdf.js", join(root, "node_modules", "html2pdf.js", "dist", "html2pdf.bundle.min.js")],
  ["/vendor/lucide.js", join(root, "node_modules", "lucide", "dist", "umd", "lucide.min.js")],
]);

if (!existsSync(dataDirectory)) mkdirSync(dataDirectory, { recursive: true });

const database = new DatabaseSync(join(dataDirectory, "efatura.sqlite"));
database.exec(`
  CREATE TABLE IF NOT EXISTS application_state (
    state_key TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audit_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function securityHeaders(contentType) {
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

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, securityHeaders("application/json; charset=utf-8"));
  response.end(JSON.stringify(payload));
}

function readJson(request) {
  return new Promise((resolveBody, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 5_000_000) reject(new Error("İstek boyutu çok büyük."));
    });
    request.on("end", () => {
      try {
        resolveBody(JSON.parse(body || "{}"));
      } catch {
        reject(new Error("Geçersiz JSON."));
      }
    });
    request.on("error", reject);
  });
}

function isValidState(state) {
  return state && typeof state === "object" && Array.isArray(state.firms) && Array.isArray(state.invoices);
}

function readPrimaryState() {
  const row = database.prepare("SELECT payload FROM application_state WHERE state_key = ?").get("primary");
  return row ? JSON.parse(row.payload) : null;
}

function normalizeStateForStorage(state) {
  state.parserVersion = Math.max(Number(state.parserVersion) || 0, 7);
  for (const invoice of state.invoices) {
    if (!["Hazır", "Kontrol"].includes(invoice.status)) continue;
    invoice.warnings = (Array.isArray(invoice.warnings) ? invoice.warnings : [])
      .filter((warning) => !["Plaka bulunamadı", "Telefon yok"].includes(warning));
    invoice.status = invoice.warnings.length ? "Kontrol" : "Hazır";
  }
  return state;
}

function writePrimaryState(state, eventType) {
  const now = new Date().toISOString();
  const normalizedState = normalizeStateForStorage(state);
  database.prepare("INSERT INTO application_state (state_key, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(state_key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at").run("primary", JSON.stringify(normalizedState), now);
  database.prepare("INSERT INTO audit_events (event_type, created_at) VALUES (?, ?)").run(eventType, now);
  return now;
}

function allowGibAttempt() {
  const cutoff = Date.now() - 10 * 60 * 1000;
  while (gibAttemptTimestamps.length && gibAttemptTimestamps[0] < cutoff) gibAttemptTimestamps.shift();
  if (gibAttemptTimestamps.length >= 10) return false;
  gibAttemptTimestamps.push(Date.now());
  return true;
}

function withTimeout(promise, timeoutMs, message) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

function safeGibError(error) {
  const message = error instanceof Error ? error.message : "GİB işlemi tamamlanamadı.";
  if (/timeout|zaman aşımı/i.test(message)) return "GİB yanıt vermedi; kayıt yerel kuyrukta bırakıldı.";
  if (/token|kullanıcı|şifre|parola|login|giriş/i.test(message)) return "GİB kullanıcı kodu veya parola doğrulanamadı.";
  return message.slice(0, 240) || "GİB işlemi tamamlanamadı.";
}

async function requestGibTestUser() {
  const response = await fetch(`${gibTestBaseUrl}/earsiv-services/esign`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
    },
    body: "assoscmd=kullaniciOner&rtype=json&",
  });
  if (!response.ok) throw new Error("GİB test portalı kullanıcı isteğini kabul etmedi.");
  const payload = await response.json();
  const userCode = String(payload.userid || "").trim();
  if (!userCode) throw new Error("Şu anda boşta GİB test hesabı bulunamadı. Birkaç dakika sonra tekrar deneyin.");
  return { userCode, password: "1" };
}

async function releaseGibTestSession(sessionId) {
  const session = gibTestSessions.get(sessionId);
  if (!session) return;
  gibTestSessions.delete(sessionId);
  try {
    await withTimeout(session.client.logout(session.token), 5_000, "GİB çıkış zaman aşımı");
  } catch {
    // The remote session expires on the GİB side even if explicit logout fails.
  }
}

async function pruneGibTestSessions() {
  const now = Date.now();
  const expiredSessionIds = [...gibTestSessions.entries()]
    .filter(([, session]) => session.expiresAt <= now)
    .map(([sessionId]) => sessionId);
  await Promise.all(expiredSessionIds.map(releaseGibTestSession));
}

async function createGibTestSession() {
  await pruneGibTestSessions();
  const suggestedCredentials = await requestGibTestUser();
  const publicTestUsers = Array.from({ length: 10 }, (_, index) => `333333${String(index + 1).padStart(2, "0")}`);
  const candidates = [...new Set([suggestedCredentials.userCode, ...publicTestUsers])];

  for (const userCode of candidates) {
    const credentials = { userCode, password: suggestedCredentials.password };
    const client = createFaturaClient("TEST");
    try {
      const token = await withTimeout(client.getToken(credentials.userCode, credentials.password), 12_000, "GİB test girişi zaman aşımı");
      if (!token) continue;
      const sessionId = randomUUID();
      gibTestSessions.set(sessionId, {
        client,
        token,
        userCode: credentials.userCode,
        expiresAt: Date.now() + gibTestSessionTtlMs,
      });
      return { ...credentials, sessionId };
    } catch {
      // The public test pool can suggest stale or occupied accounts; try the next one.
    }
  }

  throw new Error("GİB test hesabı havuzu şu anda geçerli bir hesap vermiyor. Birkaç dakika sonra tekrar deneyin.");
}

async function serveStatic(pathname, response) {
  const filePath = staticFiles.get(pathname);
  if (!filePath) {
    response.writeHead(404, securityHeaders("text/plain; charset=utf-8"));
    response.end("Bulunamadı.");
    return;
  }

  try {
    const content = await readFile(filePath);
    response.writeHead(200, securityHeaders(mimeTypes[extname(filePath)] || "application/octet-stream"));
    response.end(content);
  } catch {
    response.writeHead(404, securityHeaders("text/plain; charset=utf-8"));
    response.end("Bulunamadı.");
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", `http://${host}:${port}`);

  if (url.pathname === "/api/health" && request.method === "GET") {
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/gib/status" && request.method === "GET") {
    sendJson(response, 200, {
      environment: gibEnvironment,
      enabled: gibEnvironment === "TEST" || gibProductionEnabled,
      productionEnabled: gibProductionEnabled,
    });
    return;
  }

  if (url.pathname === "/api/google-sheets/config" && request.method === "GET") {
    sendJson(response, 200, {
      configured: Boolean(googleOAuthClientId),
      clientId: googleOAuthClientId,
    });
    return;
  }

  if (url.pathname === "/api/gib/test-user" && request.method === "POST") {
    if (gibEnvironment !== "TEST") {
      sendJson(response, 409, { error: "Geçici kullanıcı yalnızca GİB test ortamında alınabilir." });
      return;
    }
    if (!allowGibAttempt()) {
      sendJson(response, 429, { error: "Çok fazla bağlantı denemesi yapıldı. Birkaç dakika sonra tekrar deneyin." });
      return;
    }
    try {
      const credentials = await withTimeout(createGibTestSession(), 65_000, "GİB test hesabı hazırlama zaman aşımı");
      sendJson(response, 200, credentials);
    } catch (error) {
      sendJson(response, 502, { error: safeGibError(error) });
    }
    return;
  }

  if (url.pathname === "/api/gib/test-user" && request.method === "DELETE") {
    try {
      const { sessionId } = await readJson(request);
      await releaseGibTestSession(String(sessionId || ""));
      sendJson(response, 200, { ok: true });
    } catch {
      sendJson(response, 200, { ok: true });
    }
    return;
  }

  if (url.pathname === "/api/state" && request.method === "GET") {
    const row = database.prepare("SELECT payload, updated_at FROM application_state WHERE state_key = ?").get("primary");
    sendJson(response, 200, row ? { state: JSON.parse(row.payload), updatedAt: row.updated_at } : { state: null });
    return;
  }

  if (url.pathname === "/api/state" && request.method === "PUT") {
    try {
      const { state } = await readJson(request);
      if (!isValidState(state)) {
        sendJson(response, 400, { error: "Geçersiz uygulama verisi." });
        return;
      }
      const now = writePrimaryState(state, "state_saved");
      sendJson(response, 200, { ok: true, updatedAt: now });
    } catch (error) {
      sendJson(response, 400, { error: error instanceof Error ? error.message : "Kayıt yapılamadı." });
    }
    return;
  }

  if (url.pathname === "/api/gib/drafts" && request.method === "POST") {
    if (gibEnvironment === "PROD" && !gibProductionEnabled) {
      sendJson(response, 409, { error: "Canlı GİB bağlantısı güvenlik anahtarıyla açılmamış." });
      return;
    }
    if (!allowGibAttempt()) {
      sendJson(response, 429, { error: "Çok fazla bağlantı denemesi yapıldı. Birkaç dakika sonra tekrar deneyin." });
      return;
    }

    let token = "";
    let client;
    try {
      const body = await readJson(request);
      const userCode = String(body.userCode || "").trim();
      const password = String(body.password || "");
      const testSessionId = String(body.testSessionId || "").trim();
      const firmKey = String(body.firmKey || "").trim();
      const invoiceIds = Array.isArray(body.invoiceIds) ? [...new Set(body.invoiceIds.map(String))] : [];
      const hasCredentials = Boolean(userCode && password);
      const hasTestSession = gibEnvironment === "TEST" && Boolean(testSessionId);
      if ((!hasCredentials && !hasTestSession) || !firmKey || !invoiceIds.length) {
        sendJson(response, 400, { error: "Firma, GİB kullanıcı kodu, parola ve faturalar zorunlu." });
        return;
      }
      if (userCode.length > 100 || password.length > 200 || invoiceIds.length > 100) {
        sendJson(response, 400, { error: "GİB taslak isteği sınırları aşıyor." });
        return;
      }

      const state = readPrimaryState();
      if (!isValidState(state)) {
        sendJson(response, 409, { error: "Önce uygulama verilerini sunucuya kaydedin." });
        return;
      }
      const firm = state.firms.find((item) => item.key === firmKey);
      if (!firm) {
        sendJson(response, 404, { error: "Faturayı kesen firma bulunamadı." });
        return;
      }

      const invoices = invoiceIds.map((id) => state.invoices.find((invoice) => invoice.id === id)).filter(Boolean);
      if (invoices.length !== invoiceIds.length) {
        sendJson(response, 404, { error: "Seçilen faturalardan biri bulunamadı." });
        return;
      }
      const preflight = invoices.map((invoice) => ({ invoice, errors: validateGibDraft(invoice, firm) }));
      const invalid = preflight.filter((item) => item.errors.length);
      if (invalid.length) {
        sendJson(response, 422, {
          error: "Seçilen faturalar GİB taslağı için hazır değil.",
          results: invalid.map(({ invoice, errors }) => ({ id: invoice.id, ok: false, error: errors.join(", ") })),
        });
        return;
      }

      if (hasTestSession) {
        await pruneGibTestSessions();
        const session = gibTestSessions.get(testSessionId);
        if (!session) {
          sendJson(response, 401, { error: "Test oturumunun süresi doldu. Yeni bir test kullanıcısı alın." });
          return;
        }
        gibTestSessions.delete(testSessionId);
        client = session.client;
        token = session.token;
      } else {
        client = createFaturaClient(gibEnvironment);
        token = await withTimeout(client.getToken(userCode, password), 25_000, "GİB giriş zaman aşımı");
      }
      const portalUser = await withTimeout(client.getUserData(token), 20_000, "GİB firma sorgusu zaman aşımı");
      const configuredVkn = String(firm.vkn || "").replace(/\D/g, "");
      const portalVkn = String(portalUser.taxIDOrTRID || "").replace(/\D/g, "");
      const accountMismatch = Boolean(configuredVkn && portalVkn && configuredVkn !== portalVkn);
      if (gibEnvironment === "PROD" && accountMismatch) {
        sendJson(response, 409, { error: "Giriş yapılan GİB hesabı seçilen firmanın VKN bilgisiyle eşleşmiyor." });
        return;
      }

      const results = [];
      for (const invoice of invoices) {
        try {
          const created = await withTimeout(createVerifiedGibDraft(client, gibEnvironment, token, toGibPortalInvoice(invoice)), 35_000, "GİB taslak zaman aşımı");
          if (!created.draft) {
            invoice.status = "GİB Kontrol";
            invoice.gibStatus = `${gibEnvironment} Portal taslak isteği gönderildi ancak listede doğrulanamadı`;
            invoice.gibUuid = "";
            invoice.gibEnvironment = gibEnvironment;
            invoice.gibDraftCreatedAt = new Date().toISOString();
            results.push({
              id: invoice.id,
              ok: false,
              requiresReview: true,
              error: "Taslak isteği gönderildi ancak Portal listesinde doğrulanamadı. Tekrar göndermeden önce Portalı kontrol edin.",
            });
            continue;
          }
          const draft = created.draft;
          invoice.status = gibEnvironment === "TEST" ? "GİB Test Taslağı" : "GİB Taslağı";
          invoice.gibStatus = `${gibEnvironment} Portal taslağı oluşturuldu`;
          invoice.gibUuid = draft.uuid;
          invoice.gibEnvironment = gibEnvironment;
          invoice.gibDraftCreatedAt = new Date().toISOString();
          results.push({ id: invoice.id, ok: true, uuid: draft.uuid });
        } catch (error) {
          results.push({ id: invoice.id, ok: false, error: safeGibError(error) });
        }
      }

      if (results.some((result) => result.ok || result.requiresReview)) writePrimaryState(state, `gib_drafts_processed_${gibEnvironment.toLowerCase()}`);
      sendJson(response, 200, {
        environment: gibEnvironment,
        accountMismatch,
        portalAccount: { taxIDOrTRID: portalVkn, title: portalUser.title || [portalUser.name, portalUser.surname].filter(Boolean).join(" ") },
        results,
      });
    } catch (error) {
      sendJson(response, 502, { error: safeGibError(error) });
    } finally {
      if (client && token) {
        try {
          await withTimeout(client.logout(token), 5_000, "GİB çıkış zaman aşımı");
        } catch {
          // The remote session expires on the GİB side even if explicit logout fails.
        }
      }
    }
    return;
  }

  await serveStatic(url.pathname, response);
});

server.listen(port, host, () => {
  console.log(`e-Arşiv taslak sistemi http://${host}:${port} adresinde çalışıyor.`);
});

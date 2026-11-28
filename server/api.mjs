import { randomUUID } from "node:crypto";
import { createFaturaClient } from "fatura";
import { toGibPortalInvoice, validateGibDraft } from "./gib-adapter.mjs";
import { createVerifiedGibDraft } from "./gib-portal.mjs";
import {
  allowLoginAttempt,
  authenticate,
  canWrite,
  changePassword,
  clearSessionCookie,
  updateDisplayName,
  createSession,
  destroySession,
  listUsers,
  listActiveSessions,
  revokeUserSession,
  revokeOtherUserSessions,
  readCookie,
  requestPasswordReset,
  issuePasswordReset,
  resetPassword,
  sessionCookie,
  userFromToken,
} from "./accounts.mjs";
import { createBackup, latestBackup } from "./backup.mjs";
import { fieldRulesForFirm, saveFirmFields } from "./fields.mjs";
import { createNotification, listNotifications, markAllNotificationsRead, markNotificationRead } from "./notifications.mjs";
import { blankClosedFields } from "../public/js/fields.js";
import {
  createFirm,
  createInvoices,
  deleteFirm,
  deleteInvoice,
  getFirm,
  getInvoicesByIds,
  invoiceStatistics,
  listFirms,
  listInvoices,
  listUserActions,
  markInvoiceGib,
  updateFirm,
  updateInvoice,
} from "./records.mjs";
import { readJson, sendJson } from "./http.mjs";
import { createRateLimiter, validateApiRequest } from './security.mjs';

const allowLoginFromAddress = createRateLimiter({ limit: 40 });

const gibEnvironment = process.env.GIB_PORTAL_ENV === "PROD" ? "PROD" : "TEST";
const gibProductionEnabled = process.env.GIB_ENABLE_PRODUCTION === "true";
const googleOAuthClientId = String(process.env.GOOGLE_OAUTH_CLIENT_ID || "").trim();
const gibAttemptTimestamps = [];
const gibTestBaseUrl = "https://earsivportaltest.efatura.gov.tr";
const gibTestSessions = new Map();
const gibTestSessionTtlMs = 5 * 60 * 1000;

function routeId(pathname, prefix) {
  if (!pathname.startsWith(`${prefix}/`)) return "";
  return decodeURIComponent(pathname.slice(prefix.length + 1));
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

async function notifyGibResult(user, results) {
  const succeeded = results.filter((result) => result.ok).length;
  const failed = results.length - succeeded;
  if (!succeeded && !failed) return;
  const title = failed
    ? succeeded ? "GİB taslakları tamamlandı" : failed === 1 ? "GİB taslağı oluşturulamadı" : `${failed} GİB taslağı oluşturulamadı`
    : succeeded === 1 ? "GİB taslağı oluşturuldu" : `${succeeded} GİB taslağı oluşturuldu`;
  const message = failed
    ? succeeded
      ? `${succeeded} fatura için taslak oluşturuldu, ${failed} fatura için işlem tamamlanamadı.`
      : `${failed} fatura için GİB taslağı oluşturulamadı. Portal yanıtlarını kontrol edin.`
    : `${succeeded} fatura için GİB taslağı doğrulandı.`;
  try {
    await createNotification({
      userId: user.id,
      tur: failed ? "uyari" : "basari",
      baslik: title,
      mesaj: message,
      baglanti: "archive.html",
    });
  } catch (error) {
    console.error("GİB bildirimi oluşturulamadı.", error);
  }
}

async function notifyGibFailure(user, message) {
  try {
    await createNotification({
      userId: user.id,
      tur: "uyari",
      baslik: "GİB taslağı oluşturulamadı",
      mesaj: message,
      baglanti: "archive.html",
    });
  } catch (error) {
    console.error("GİB bildirimi oluşturulamadı.", error);
  }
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

async function createGibTestSession(userId) {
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
        userId: String(userId),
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

async function currentUser(request) {
  return userFromToken(readCookie(request, "hf_session"));
}

async function requireUser(request, response) {
  const user = await currentUser(request);
  if (!user) {
    sendJson(response, 401, { error: "Giriş yapın." });
    return null;
  }
  return user;
}

function requireWriter(user, response) {
  if (canWrite(user)) return true;
  sendJson(response, 403, { error: "Bu rol kayıt oluşturamaz veya değiştiremez." });
  return false;
}

async function handleGibDrafts(request, response, user) {
  if (gibEnvironment === "PROD" && !gibProductionEnabled) {
    sendJson(response, 409, { error: "Canlı GİB bağlantısı güvenlik anahtarıyla açılmamış." });
    return;
  }
  if (!allowGibAttempt()) {
    sendJson(response, 429, { error: "Çok fazla bağlantı denemesi yapıldı. Birkaç dakika sonra tekrar deneyin." });
    return;
  }
  if (!requireWriter(user, response)) return;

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

    const firm = await getFirm(firmKey);
    if (!firm) {
      sendJson(response, 404, { error: "Faturayı kesen firma bulunamadı." });
      return;
    }
    const fieldRules = await fieldRulesForFirm(firm.id);

    const loadedInvoices = await getInvoicesByIds(invoiceIds);
    const invoices = invoiceIds.map((id) => loadedInvoices.find((invoice) => invoice.id === id)).filter(Boolean);
    if (invoices.length !== invoiceIds.length) {
      sendJson(response, 404, { error: "Seçilen faturalardan biri bulunamadı." });
      return;
    }
    const preparedInvoices = invoices.map((invoice) => blankClosedFields(invoice, fieldRules));
    const preflight = preparedInvoices.map((invoice) => ({ invoice, errors: validateGibDraft(invoice, firm, fieldRules) }));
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
      if (!session || session.userId !== String(user.id)) {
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
    for (const invoice of preparedInvoices) {
      try {
        const created = await withTimeout(createVerifiedGibDraft(client, gibEnvironment, token, toGibPortalInvoice(invoice)), 35_000, "GİB taslak zaman aşımı");
        if (!created.draft) {
          await markInvoiceGib(user, invoice.id, {
            code: "gib_kontrol",
            environment: gibEnvironment,
            portalId: null,
            message: `${gibEnvironment} Portal taslak isteği gönderildi ancak listede doğrulanamadı`,
            ok: false,
          });
          results.push({
            id: invoice.id,
            ok: false,
            requiresReview: true,
            error: "Taslak isteği gönderildi ancak Portal listesinde doğrulanamadı. Tekrar göndermeden önce Portalı kontrol edin.",
          });
          continue;
        }
        const draft = created.draft;
        await markInvoiceGib(user, invoice.id, {
          code: gibEnvironment === "TEST" ? "gib_test_taslagi" : "gib_taslagi",
          environment: gibEnvironment,
          portalId: draft.uuid,
          message: `${gibEnvironment} Portal taslağı oluşturuldu`,
          ok: true,
        });
        results.push({ id: invoice.id, ok: true, uuid: draft.uuid });
      } catch (error) {
        results.push({ id: invoice.id, ok: false, error: safeGibError(error) });
      }
    }

    await notifyGibResult(user, results);
    sendJson(response, 200, {
      environment: gibEnvironment,
      accountMismatch,
      portalAccount: { taxIDOrTRID: portalVkn, title: portalUser.title || [portalUser.name, portalUser.surname].filter(Boolean).join(" ") },
      results,
    });
  } catch (error) {
    const message = safeGibError(error);
    await notifyGibFailure(user, message);
    sendJson(response, 502, { error: message });
  } finally {
    if (client && token) {
      try {
        await withTimeout(client.logout(token), 5_000, "GİB çıkış zaman aşımı");
      } catch {
        // The remote session expires on the GİB side even if explicit logout fails.
      }
    }
  }
}

export async function handleApi(request, response, url) {
  if (!url.pathname.startsWith("/api/")) return false;
  try {
    validateApiRequest(request);
  } catch (error) {
    sendJson(response, error.statusCode || 500, { error: error.message });
    return true;
  }

  if (url.pathname === "/api/health" && request.method === "GET") {
    sendJson(response, 200, { ok: true, database: "postgresql" });
    return true;
  }

  if (url.pathname === "/api/oturum" && request.method === "GET") {
    sendJson(response, 200, { user: await currentUser(request) });
    return true;
  }

  if (url.pathname === "/api/oturum" && request.method === "POST") {
    if (!allowLoginFromAddress(request.socket.remoteAddress || 'local')) {
      sendJson(response, 429, { error: 'Çok fazla giriş denemesi yapıldı. Birkaç dakika sonra tekrar deneyin.' });
      return true;
    }
    try {
      const body = await readJson(request, { maxBytes: 16_384 });
      const email = String(body.email || "").trim();
      const password = String(body.password || "");
      if (!allowLoginAttempt(`login:${email.toLowerCase()}`)) {
        sendJson(response, 429, { error: "Çok fazla giriş denemesi yapıldı. Birkaç dakika sonra tekrar deneyin." });
        return true;
      }
      if (!email || email.length > 254 || password.length < 8 || password.length > 1024) {
        sendJson(response, 400, { error: "E-posta ve en az 8 karakterli parola girin." });
        return true;
      }
      const user = await authenticate(email, password);
      if (!user) {
        sendJson(response, 401, { error: "E-posta veya parola hatalı." });
        return true;
      }
      const session = createSession(user, Boolean(body.remember), {
        userAgent: request.headers['user-agent'],
        ipAddress: request.socket.remoteAddress,
      });
      sendJson(response, 200, { user }, { "Set-Cookie": sessionCookie(session.token, session.maxAgeSeconds) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/oturum" && request.method === "DELETE") {
    destroySession(readCookie(request, "hf_session"));
    sendJson(response, 200, { ok: true }, { "Set-Cookie": clearSessionCookie() });
    return true;
  }

  if (url.pathname === "/api/oturum/sifre-unuttum" && request.method === "POST") {
    try {
      const body = await readJson(request, { maxBytes: 16_384 });
      sendJson(response, 200, await requestPasswordReset(body.email));
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: 'Sıfırlama isteği tamamlanamadı.' });
    }
    return true;
  }

  if (url.pathname === "/api/oturum/sifre-sifirla" && request.method === "POST") {
    if (!allowLoginAttempt(`reset:${request.socket.remoteAddress || "local"}`)) {
      sendJson(response, 429, { error: "Çok fazla sıfırlama denemesi yapıldı. Birkaç dakika sonra tekrar deneyin." });
      return true;
    }
    try {
      const body = await readJson(request);
      await resetPassword(body.token, body.newPassword);
      sendJson(response, 200, { ok: true });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      sendJson(response, statusCode, { error: statusCode === 500 ? "Parola sıfırlanamadı." : error.message });
    }
    return true;
  }

  const user = await requireUser(request, response);
  if (!user) return true;

  if (url.pathname === '/api/hesap/oturumlar' && request.method === 'GET') {
    sendJson(response, 200, {
      sessions: listActiveSessions(user.id, readCookie(request, 'hf_session')),
    });
    return true;
  }

  if (url.pathname === '/api/hesap/oturumlar' && request.method === 'DELETE') {
    try {
      const result = revokeOtherUserSessions(user.id, readCookie(request, 'hf_session'));
      sendJson(response, 200, { ok: true, ...result });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  const sessionRoute = url.pathname.match(/^\/api\/hesap\/oturumlar\/([A-Za-z0-9_-]{22})$/);
  if (sessionRoute && request.method === 'DELETE') {
    try {
      const result = revokeUserSession(user.id, sessionRoute[1], readCookie(request, 'hf_session'));
      sendJson(response, 200, { ok: true, ...result }, result.current ? { 'Set-Cookie': clearSessionCookie() } : {});
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/kullanicilar/sifre-sifirlama" && request.method === "POST") {
    if (user.roleCode !== "sistem_yoneticisi") {
      sendJson(response, 403, { error: "Bu işlem yalnızca sistem yöneticisine açıktır." });
      return true;
    }
    if (!allowLoginAttempt(`admin-reset:${user.id}`)) {
      sendJson(response, 429, { error: "Çok fazla sıfırlama denemesi yapıldı. Birkaç dakika sonra tekrar deneyin." });
      return true;
    }
    try {
      const body = await readJson(request);
      const result = await issuePasswordReset(user, body.email, body.currentPassword);
      sendJson(response, 201, result);
    } catch (error) {
      const statusCode = error.statusCode || 500;
      sendJson(response, statusCode, { error: statusCode === 500 ? "Sıfırlama bağlantısı oluşturulamadı." : error.message });
    }
    return true;
  }

  if (url.pathname === "/api/bildirimler" && request.method === "GET") {
    try {
      sendJson(response, 200, await listNotifications(user.id));
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  const notificationReadRoute = url.pathname.match(/^\/api\/bildirimler\/(\d+)\/okundu$/);
  if (notificationReadRoute && request.method === "PATCH") {
    try {
      sendJson(response, 200, { notification: await markNotificationRead(user.id, notificationReadRoute[1]) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/bildirimler/okundu" && request.method === "POST") {
    try {
      const updated = await markAllNotificationsRead(user.id);
      sendJson(response, 200, { updated, unreadCount: 0 });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/istatistik" && request.method === "GET") {
    try {
      sendJson(response, 200, await invoiceStatistics(url));
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/yedek" && request.method === "GET") {
    try {
      sendJson(response, 200, { backup: await latestBackup() });
    } catch {
      sendJson(response, 500, { error: "Yedek durumu alınamadı." });
    }
    return true;
  }

  if (url.pathname === "/api/yedek" && request.method === "POST") {
    try {
      sendJson(response, 200, { backup: await createBackup(user) });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      sendJson(response, statusCode, { error: statusCode === 500 && !error.statusCode ? "Yedek alınamadı." : error.message });
    }
    return true;
  }

  if (url.pathname === "/api/hesap" && request.method === "PUT") {
    if (!allowLoginAttempt(`change-password:${user.id}`)) {
      sendJson(response, 429, { error: 'Çok fazla parola denemesi yapıldı. Birkaç dakika sonra tekrar deneyin.' });
      return true;
    }
    try {
      const body = await readJson(request, { maxBytes: 16_384 });
      await changePassword(user.id, body.currentPassword, body.newPassword);
      sendJson(response, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie() });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/hesap" && request.method === "PATCH") {
    try {
      const body = await readJson(request);
      const updated = await updateDisplayName(user.id, body.adSoyad);
      sendJson(response, 200, { user: updated });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/islem-kayitlari" && request.method === "GET") {
    try {
      sendJson(response, 200, { records: await listUserActions(user.id) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/kullanicilar" && request.method === "GET") {
    try {
      sendJson(response, 200, { users: await listUsers(user) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/firmalar" && request.method === "GET") {
    sendJson(response, 200, { firms: await listFirms(url) });
    return true;
  }

  if (url.pathname === "/api/firmalar" && request.method === "POST") {
    if (!requireWriter(user, response)) return true;
    try {
      sendJson(response, 201, { firm: await createFirm(user, await readJson(request)) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  const fieldRoute = url.pathname.match(/^\/api\/firmalar\/(\d+)\/alanlar$/);
  if (fieldRoute && request.method === "PUT") {
    if (!requireWriter(user, response)) return true;
    try {
      const body = await readJson(request);
      const fields = await saveFirmFields(user, fieldRoute[1], body.fields || body);
      sendJson(response, 200, { fields });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  const firmId = routeId(url.pathname, "/api/firmalar");
  if (firmId && request.method === "PUT") {
    if (!requireWriter(user, response)) return true;
    try {
      sendJson(response, 200, { firm: await updateFirm(user, firmId, await readJson(request)) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (firmId && request.method === "DELETE") {
    if (!requireWriter(user, response)) return true;
    try {
      sendJson(response, 200, await deleteFirm(user, firmId));
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/faturalar" && request.method === "GET") {
    try {
      sendJson(response, 200, { invoices: await listInvoices(url) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/faturalar" && request.method === "POST") {
    if (!requireWriter(user, response)) return true;
    try {
      const body = await readJson(request);
      sendJson(response, 201, { invoices: await createInvoices(user, body.invoices) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  const invoiceId = routeId(url.pathname, "/api/faturalar");
  if (invoiceId && request.method === "PUT") {
    if (!requireWriter(user, response)) return true;
    try {
      sendJson(response, 200, { invoice: await updateInvoice(user, invoiceId, await readJson(request)) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (invoiceId && request.method === "DELETE") {
    if (!requireWriter(user, response)) return true;
    try {
      sendJson(response, 200, await deleteInvoice(user, invoiceId));
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/gib/status" && request.method === "GET") {
    sendJson(response, 200, {
      environment: gibEnvironment,
      enabled: gibEnvironment === "TEST" || gibProductionEnabled,
      productionEnabled: gibProductionEnabled,
    });
    return true;
  }

  if (url.pathname === "/api/google-sheets/config" && request.method === "GET") {
    sendJson(response, 200, {
      configured: Boolean(googleOAuthClientId),
      clientId: googleOAuthClientId,
    });
    return true;
  }

  if (url.pathname === "/api/gib/test-user" && request.method === "POST") {
    if (!requireWriter(user, response)) return true;
    if (gibEnvironment !== "TEST") {
      sendJson(response, 409, { error: "Geçici kullanıcı yalnızca GİB test ortamında alınabilir." });
      return true;
    }
    if (!allowGibAttempt()) {
      sendJson(response, 429, { error: "Çok fazla bağlantı denemesi yapıldı. Birkaç dakika sonra tekrar deneyin." });
      return true;
    }
    try {
      const credentials = await withTimeout(createGibTestSession(user.id), 65_000, "GİB test hesabı hazırlama zaman aşımı");
      sendJson(response, 200, credentials);
    } catch (error) {
      sendJson(response, 502, { error: safeGibError(error) });
    }
    return true;
  }

  if (url.pathname === "/api/gib/test-user" && request.method === "DELETE") {
    try {
      const { sessionId } = await readJson(request);
      const id = String(sessionId || '');
      if (gibTestSessions.get(id)?.userId === String(user.id)) await releaseGibTestSession(id);
      sendJson(response, 200, { ok: true });
    } catch {
      sendJson(response, 200, { ok: true });
    }
    return true;
  }

  if (url.pathname === "/api/gib/drafts" && request.method === "POST") {
    await handleGibDrafts(request, response, user);
    return true;
  }

  sendJson(response, 404, { error: "Bulunamadı." });
  return true;
}

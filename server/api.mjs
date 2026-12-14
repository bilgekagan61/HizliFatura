import { createFaturaClient } from "fatura";
import { emailError } from "../public/js/account-validation.js";
import { query } from './db.mjs';
import { portalDate, toGibPortalInvoice, validateGibDraft } from "./gib-adapter.mjs";
import { createVerifiedGibDraft, verifiedOfficialDocumentNumber } from "./gib-portal.mjs";
import {
  allowLoginAttempt,
  authenticate,
  canWrite,
  changePassword,
  clearSessionCookie,
  createCustomerAccount,
  updateDisplayName,
  createSession,
  destroySession,
  finishOnboarding,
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
import { assertGibCredits, decideCreditPackage, getCreditAccount, releaseGibCredit, requestCreditPackage, reserveGibCredit } from './credits.mjs';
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
  invoiceStatusCounts,
  invoiceStatistics,
  listBulkCheckInvoices,
  listFirms,
  listInvoices,
  listUserActions,
  markInvoiceGib,
  recordOfficialInvoice,
  updateFirm,
  updateInvoice,
} from "./records.mjs";
import { readJson, sendJson } from "./http.mjs";
import { acceptPilotInvite, createPilotApplication, inspectPilotInvite, issuePilotInvite, listPilotApplications, revokePilotInvite } from './pilot.mjs';
import { pilotApplicationsOpen } from './public-site.mjs';
import { createRateLimiter, validateApiRequest } from './security.mjs';

const allowLoginFromAddress = createRateLimiter({ limit: 40 });
const allowPilotRequest = createRateLimiter({ limit: 30 });

const gibEnvironment = process.env.GIB_PORTAL_ENV === "PROD" ? "PROD" : "TEST";
const gibProductionEnabled = process.env.GIB_ENABLE_PRODUCTION === "true";
const allowGibAttempt = createRateLimiter({ limit: 10 });

function routeId(pathname, prefix) {
  if (!pathname.startsWith(`${prefix}/`)) return "";
  return decodeURIComponent(pathname.slice(prefix.length + 1));
}

function withTimeout(promise, timeoutMs, message) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

async function loginToGib(client, userCode, password) {
  // The SDK interpolates these values directly into an URL-encoded form body.
  const login = client.getToken(encodeURIComponent(userCode), encodeURIComponent(password));
  const token = await withTimeout(login, 25_000, "GİB giriş zaman aşımı");
  if (!token) throw new Error("GİB giriş oturumu açılamadı.");
  return token;
}

function safeGibError(error) {
  const message = error instanceof Error ? error.message : "GİB işlemi tamamlanamadı.";
  if (/timeout|zaman aşımı/i.test(message)) return "GİB yanıt vermedi; kayıt yerel kuyrukta bırakıldı.";
  if (/token|kullanıcı|şifre|parola|login|giriş/i.test(message)) return "GİB kullanıcı kodu veya parola doğrulanamadı.";
  return message.slice(0, 240) || "GİB işlemi tamamlanamadı.";
}

function portalFailure(error, stage, environment) {
  if (stage === "prepare") {
    if (error.statusCode >= 400 && error.statusCode < 500) return { status: error.statusCode, message: error.message };
    return { status: 500, message: "Faturalar hazırlanırken uygulamada bir hata oluştu. Portal'a gönderim başlamadı." };
  }
  if (/timeout|zaman aşımı/i.test(error.message) || error.name === "TimeoutError") {
    return { status: 504, message: "GİB Portal zamanında yanıt vermedi. Birkaç dakika sonra tekrar deneyin." };
  }
  if (error instanceof SyntaxError || /fetch failed|network/i.test(error.message)) {
    return { status: 502, message: "GİB Portal ile bağlantı kurulamadı veya geçerli bir yanıt alınamadı." };
  }
  if (stage === "login" && environment === "TEST") return { status: 422, message: "GİB test hesabıyla giriş yapılamadı. Test hesabınızın kullanıcı kodunu ve parolasını kontrol edin." };
  if (stage === "login") return { status: 422, message: "GİB Portal girişi doğrulanamadı. Firma hesabının kullanıcı kodunu ve parolasını kontrol edin." };
  if (environment === "TEST") return { status: 502, message: "GİB test oturumu doğrulanamadı. Test hesabınızla yeniden giriş yapıp deneyin." };
  return { status: 502, message: "GİB Portal'da firma hesabı bilgileri doğrulanamadı. Yeniden giriş yapıp deneyin." };
}

function sendPortalFailure(response, { status, message }) {
  sendJson(response, status, { error: message }, undefined, { publicError: message });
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
  if (!requireWriter(user, response)) return;

  let token = "";
  let client;
  let stage = "prepare";
  try {
    const body = await readJson(request);
    const userCode = String(body.userCode || "").trim();
    const password = String(body.password || "");
    const firmKey = String(body.firmKey || "").trim();
    const invoiceIds = Array.isArray(body.invoiceIds) ? [...new Set(body.invoiceIds.map(String))] : [];
    if (!userCode || !password || !firmKey || !invoiceIds.length) {
      sendJson(response, 400, { error: "Firma, GİB kullanıcı kodu, parola ve faturalar zorunlu." });
      return;
    }
    if (userCode.length > 100 || password.length > 200 || invoiceIds.length > 100) {
      sendJson(response, 400, { error: "GİB taslak isteği sınırları aşıyor." });
      return;
    }

    const firm = await getFirm(user, firmKey);
    if (!firm) {
      sendJson(response, 404, { error: "Faturayı kesen firma bulunamadı." });
      return;
    }
    const [fieldRules, loadedInvoices] = await Promise.all([
      fieldRulesForFirm(firm.id),
      getInvoicesByIds(user, invoiceIds),
    ]);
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

    if (gibEnvironment === 'PROD') await assertGibCredits(user.id, preparedInvoices.length);
    if (!allowGibAttempt(user.id)) {
      return sendJson(response, 429, { error: "Çok fazla bağlantı denemesi yapıldı. Birkaç dakika sonra tekrar deneyin." });
    }
    stage = "login";
    client = createFaturaClient(gibEnvironment);
    token = await loginToGib(client, userCode, password);
    stage = "account";
    const portalUser = await withTimeout(client.getUserData(token), 20_000, "GİB firma sorgusu zaman aşımı");
    const configuredVkn = String(firm.vkn || "").replace(/\D/g, "");
    const portalVkn = String(portalUser.taxIDOrTRID || "").replace(/\D/g, "");
    const accountMismatch = Boolean(configuredVkn && portalVkn && configuredVkn !== portalVkn);
    if (gibEnvironment === "PROD" && (!configuredVkn || configuredVkn !== portalVkn)) {
      sendJson(response, 409, { error: "Giriş yapılan GİB hesabı seçilen firmanın VKN bilgisiyle eşleşmiyor." });
      return;
    }

    const results = [];
    let previousSnapshot;
    for (const invoice of preparedInvoices) {
      let creditReservation;
      const baseline = previousSnapshot;
      previousSnapshot = undefined;
      const controller = new AbortController();
      try {
        if (gibEnvironment === 'PROD') creditReservation = await reserveGibCredit(user.id, invoice.id, firm.id);
        const draftRequest = createVerifiedGibDraft(client, gibEnvironment, token, toGibPortalInvoice(invoice), {
          previousSnapshot: baseline,
          signal: controller.signal,
        });
        const created = await withTimeout(draftRequest, 35_000, "GİB taslak zaman aşımı");
        if (!created.draft) {
          await markInvoiceGib(user, invoice.id, firm.id, {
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
        const { charged } = await markInvoiceGib(user, invoice.id, firm.id, {
          code: gibEnvironment === "TEST" ? "gib_test_taslagi" : "gib_taslagi",
          environment: gibEnvironment,
          portalId: draft.uuid,
          message: `${gibEnvironment} Portal taslağı oluşturuldu`,
          ok: true,
          creditReservation,
        });
        creditReservation = null;
        previousSnapshot = created.snapshot;
        results.push({ id: invoice.id, ok: true, uuid: draft.uuid, charged });
      } catch (error) {
        results.push({ id: invoice.id, ok: false, error: safeGibError(error) });
      } finally {
        controller.abort();
        if (creditReservation) {
          await releaseGibCredit(user.id, invoice.id, creditReservation).catch((error) => {
            console.error('Kontör ayırma kaydı kapatılamadı.', error.code || error.name);
          });
        }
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
    const failure = portalFailure(error, stage, gibEnvironment);
    await notifyGibFailure(user, failure.message);
    sendPortalFailure(response, failure);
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

async function handleGibIssuanceCheck(request, response, user) {
  if (!gibProductionEnabled) return sendJson(response, 409, { error: 'Canlı Portal doğrulaması kapalı.' });
  if (!requireWriter(user, response)) return;
  let token;
  let client;
  try {
    const body = await readJson(request, { maxBytes: 32_768 });
    const userCode = String(body.userCode || '').trim();
    const password = String(body.password || '');
    const firmKey = String(body.firmKey || '');
    const ids = Array.isArray(body.invoiceIds) ? [...new Set(body.invoiceIds.map(String))] : [];
    if (!/^[1-9]\d{0,17}$/.test(firmKey) || !userCode || userCode.length > 100 || !password || password.length > 200
      || !ids.length || ids.length > 100 || ids.some((id) => !/^[1-9]\d{0,17}$/.test(id))) {
      return sendJson(response, 400, { error: 'Portal hesabı, firma ve kontrol edilecek faturalar gerekli.' });
    }
    const [firm, invoices] = await Promise.all([getFirm(user, firmKey), getInvoicesByIds(user, ids)]);
    if (!firm || invoices.length !== ids.length) {
      return sendJson(response, 404, { error: 'Seçilen firma veya fatura bulunamadı.' });
    }
    if (invoices.some((invoice) => invoice.issuerKey !== firmKey
      || invoice.gibEnvironment !== 'PROD' || !invoice.gibUuid || !['GİB Taslağı', 'Resmi Kesildi'].includes(invoice.status))) {
      return sendJson(response, 422, { error: 'Seçilen kayıtların aynı firmaya ait canlı Portal faturaları olması gerekir.' });
    }
    if (!allowGibAttempt(user.id)) return sendJson(response, 429, { error: 'Çok fazla Portal denemesi yapıldı.' });
    client = createFaturaClient('PROD');
    token = await loginToGib(client, userCode, password);
    const portalUser = await withTimeout(client.getUserData(token), 20_000, 'GİB firma sorgusu zaman aşımı');
    const issuerTaxId = String(firm.vkn || '').replace(/\D/g, '');
    if (!issuerTaxId || issuerTaxId !== String(portalUser.taxIDOrTRID || '').replace(/\D/g, '')) {
      return sendJson(response, 409, { error: 'Portal hesabı seçili firmanın VKN bilgisiyle eşleşmiyor.' });
    }
    const byDate = new Map();
    const results = [];
    for (const invoice of invoices) {
      try {
        if (invoice.status === 'Resmi Kesildi') {
          results.push({ id: invoice.id, ok: true, charged: false, documentNumber: invoice.officialNo });
          continue;
        }
        const date = portalDate(invoice.issueDate);
        if (!byDate.has(date)) byDate.set(date, withTimeout(client.getAllInvoicesByDateRange(token, {
          startDate: date, endDate: date,
        }), 20_000, 'Portal onay kontrolü zaman aşımı'));
        const documentNumber = verifiedOfficialDocumentNumber(await byDate.get(date), invoice.gibUuid);
        if (!documentNumber) {
          results.push({ id: invoice.id, ok: false, error: 'Portal onayı ve resmi belge numarası birlikte doğrulanamadı.' });
          continue;
        }
        results.push({ id: invoice.id, ok: true, ...await recordOfficialInvoice(invoice, documentNumber) });
      } catch (error) {
        results.push({ id: invoice.id, ok: false, error: error.statusCode ? error.message : 'Bu kayıt için Portal onayı kontrol edilemedi.' });
      }
    }
    sendJson(response, 200, { results });
  } catch (error) {
    sendJson(response, error.statusCode || 502, { error: safeGibError(error) });
  } finally {
    if (client && token) {
      try { await withTimeout(client.logout(token), 5_000, 'GİB çıkış zaman aşımı'); } catch { /* Portal session expires. */ }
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
    try {
      await query({ text: 'SELECT 1', query_timeout: 3000 });
    } catch {
      sendJson(response, 503, { ok: false, database: 'postgresql' });
      return true;
    }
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
      // Existing API clients can also sign in with a username.
      const invalidEmail = email.includes("@") && emailError(email);
      if (invalidEmail || !email || email.length > 254 || password.length < 8 || password.length > 1024) {
        sendJson(response, 400, { error: invalidEmail || "E-posta ve 8 ile 1024 karakter arasında parola girin." });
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
      const error = emailError(body.email);
      if (error) sendJson(response, 400, { error });
      else sendJson(response, 200, await requestPasswordReset(body.email));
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

  if (request.method === 'POST' && ['/api/pilot-basvurular', '/api/davetler/kontrol', '/api/davetler/kabul'].includes(url.pathname)) {
    if (!allowPilotRequest(`${url.pathname}:${request.socket.remoteAddress || 'local'}`)) {
      sendJson(response, 429, { error: 'Çok fazla istek gönderildi. Birkaç dakika sonra tekrar deneyin.' });
      return true;
    }
    try {
      const body = await readJson(request, { maxBytes: 4096 });
      if (url.pathname === '/api/pilot-basvurular') {
        if (!pilotApplicationsOpen()) {
          const error = 'Pilot başvuruları şu anda kapalı.';
          sendJson(response, 503, { error }, {}, { publicError: error });
          return true;
        }
        await createPilotApplication(body);
        sendJson(response, 202, { ok: true });
      } else if (url.pathname === '/api/davetler/kontrol') {
        sendJson(response, 200, await inspectPilotInvite(body.token));
      } else {
        await acceptPilotInvite(body.token, body.password);
        sendJson(response, 201, { ok: true });
      }
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  const user = await requireUser(request, response);
  if (!user) return true;

  if (url.pathname === '/api/hesap/baslangic-turu' && request.method === 'POST') {
    await finishOnboarding(user.id);
    sendJson(response, 200, { onboardingPending: false });
    return true;
  }

  const pilotInvite = url.pathname.match(/^\/api\/yonetim\/basvurular\/([1-9]\d{0,17})\/davet$/);
  if (url.pathname === '/api/yonetim/basvurular' || pilotInvite) {
    if (user.roleCode !== 'sistem_yoneticisi') {
      sendJson(response, 403, { error: 'Bu işlem yalnızca sistem yöneticisine açıktır.' });
      return true;
    }
    try {
      if (!pilotInvite && request.method === 'GET') {
        sendJson(response, 200, await listPilotApplications(url.searchParams.get('onceki')));
      } else if (pilotInvite && request.method === 'POST') {
        sendJson(response, 201, await issuePilotInvite(pilotInvite[1]));
      } else if (pilotInvite && request.method === 'DELETE') {
        await revokePilotInvite(pilotInvite[1]);
        sendJson(response, 200, { ok: true });
      } else {
        sendJson(response, 405, { error: 'Bu işlem desteklenmiyor.' });
      }
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === '/api/kontor' && request.method === 'GET') {
    sendJson(response, 200, await getCreditAccount(user, url.searchParams.get('detay') === '1'));
    return true;
  }

  const creditDecision = url.pathname.match(/^\/api\/kontor\/talepler\/([1-9]\d{0,17})\/karar$/);
  if (request.method === 'POST' && (url.pathname === '/api/kontor/talepler' || creditDecision)) {
    if (!requireWriter(user, response)) return true;
    try {
      const body = await readJson(request, { maxBytes: 1024 });
      const creditRequest = creditDecision
        ? await decideCreditPackage(user, creditDecision[1], body?.decision)
        : await requestCreditPackage(user, body?.packageCode);
      sendJson(response, creditDecision ? 200 : 201, { request: creditRequest });
    } catch (error) {
      const status = error.statusCode || 500;
      sendJson(response, status, { error: status >= 500 ? 'Paket talebi işlenemedi.' : error.message });
    }
    return true;
  }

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
      sendJson(response, 200, await invoiceStatistics(user, url));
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

  if (url.pathname === "/api/kullanicilar" && request.method === "POST") {
    if (user.roleCode !== 'sistem_yoneticisi') {
      sendJson(response, 403, { error: 'Kullanıcı hesabını yalnızca sistem yöneticisi açabilir.' });
      return true;
    }
    if (!allowPilotRequest(`create-user:${user.id}`)) {
      sendJson(response, 429, { error: 'Çok fazla hesap oluşturma isteği gönderildi. Birkaç dakika sonra tekrar deneyin.' });
      return true;
    }
    try {
      sendJson(response, 201, await createCustomerAccount(user, await readJson(request, { maxBytes: 4096 })));
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/firmalar" && request.method === "GET") {
    sendJson(response, 200, { firms: await listFirms(user, url) });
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

  if (url.pathname === "/api/faturalar/ozet" && request.method === "GET") {
    sendJson(response, 200, await invoiceStatusCounts(user, url.searchParams.get("tarih")));
    return true;
  }

  if (url.pathname === "/api/faturalar/toplu-kontrol" && request.method === "GET") {
    sendJson(response, 200, { invoices: await listBulkCheckInvoices(user) });
    return true;
  }

  if (url.pathname === "/api/faturalar" && request.method === "GET") {
    try {
      sendJson(response, 200, { invoices: await listInvoices(user, url) });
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
  if (invoiceId && request.method === "GET") {
    const [invoice] = await getInvoicesByIds(user, [invoiceId]);
    if (!invoice) sendJson(response, 404, { error: "Düzenlenecek fatura bulunamadı. Faturalar ekranına dönüp kaydı yeniden açın." });
    else sendJson(response, 200, { invoice });
    return true;
  }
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

  if (url.pathname === "/api/gib/drafts" && request.method === "POST") {
    await handleGibDrafts(request, response, user);
    return true;
  }

  if (url.pathname === '/api/gib/issuance-check' && request.method === 'POST') {
    await handleGibIssuanceCheck(request, response, user);
    return true;
  }

  sendJson(response, 404, { error: "Bulunamadı." });
  return true;
}

// HTTP adreslerini ve yöntemlerini eşleştirir, yetki ve veri kontrollerini uygular.
import { gibStatus, handleGibDrafts, handleGibIssuanceCheck } from './gib-api.mjs';
import { emailError } from "../public/js/account-validation.js";
import { query } from './db.mjs';
import {
  allowLoginAttempt,
  authenticate,
  canOperateInvoices,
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
import { decideCreditPackage, getCreditAccount, listCreditHistory, listPendingCreditRequests, requestCreditPackage } from './credits.mjs';
import { saveFirmFields } from "./fields.mjs";
import { listNotifications, markAllNotificationsRead, markNotificationRead } from "./notifications.mjs";
import {
  createFirm,
  createInvoices,
  deleteFirm,
  deleteInvoice,
  getInvoicesByIds,
  invoiceStatusCounts,
  invoiceStatistics,
  listBulkCheckInvoices,
  listFirms,
  listInvoices,
  listUserActions,
  updateFirm,
  updateInvoice,
} from "./records.mjs";
import { readJson, sendJson } from "./http.mjs";
import { acceptPilotInvite, createPilotApplication, inspectPilotInvite, issuePilotInvite, listPilotApplications, revokePilotInvite } from './pilot.mjs';
import { pilotApplicationsOpen } from './public-site.mjs';
import { createRateLimiter, validateApiRequest } from './security.mjs';
import { answerSupportTicket, createSupportTicket, getSupportTicket, listSupportTickets } from './support.mjs';

const allowLoginFromAddress = createRateLimiter({ limit: 40 });
const allowPilotRequest = createRateLimiter({ limit: 30 });
const allowSupportRequest = createRateLimiter({ limit: 10 });

function routeId(pathname, prefix, suffix = "") {
  if (!pathname.startsWith(prefix + "/") || !pathname.endsWith(suffix)) return "";
  const id = pathname.slice(prefix.length + 1, pathname.length - suffix.length);
  // PostgreSQL bigint sınırını aşan yollar bir kayda karşılık gelemez.
  return /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n ? id : "";
}

async function currentUser(request, options) {
  return userFromToken(readCookie(request, "hf_session"), options);
}

// Oturumu bulunmayan istekleri 401 yanıtıyla durdurur.
async function requireUser(request, response, options) {
  const user = await currentUser(request, options);
  if (!user) {
    sendJson(response, 401, { error: "Giriş yapın." });
    return null;
  }
  return user;
}

// Fatura ve firma işlemlerinde normal kullanıcı rolü zorunludur.
function requireInvoiceOperator(user, response) {
  if (canOperateInvoices(user)) return true;
  sendJson(response, 403, { error: "Firma ve fatura işlemleri normal kullanıcı hesabına açıktır." });
  return false;
}

// API isteklerini yol ve HTTP yöntemine göre işler, uygun durum kodunu döndürür.
export async function handleApi(request, response, url) {
  if (!url.pathname.startsWith("/api/")) return false;
  try {
    validateApiRequest(request);
  } catch (error) {
    sendJson(response, error.statusCode || 500, { error: error.message });
    return true;
  }

  // Desteklenen HTTP yöntemlerini, yolları eşleştiren aynı kontrollerden topla.
  const allowed = new Set();
  function matches(pathMatches, method) {
    if (!pathMatches) return false;
    allowed.add(method);
    return request.method === method;
  }
  function methodNotAllowed() {
    sendJson(response, 405, { error: "Bu işlem desteklenmiyor." }, { Allow: [...allowed].join(", ") });
    return true;
  }

  if (matches(url.pathname === "/api/health", "GET")) {
    try {
      await query({ text: 'SELECT 1', query_timeout: 3000 });
    } catch {
      sendJson(response, 503, { ok: false, database: 'postgresql' });
      return true;
    }
    sendJson(response, 200, { ok: true, database: "postgresql" });
    return true;
  }

  if (matches(url.pathname === "/api/oturum", "GET")) {
    sendJson(response, 200, { user: await currentUser(request) });
    return true;
  }

  // Giriş isteğinde kimlik bilgileri ve deneme sınırı kontrol edilir.
  if (matches(url.pathname === "/api/oturum", "POST")) {
    if (!allowLoginFromAddress(request.socket.remoteAddress || 'local')) {
      sendJson(response, 429, { error: 'Çok fazla giriş denemesi yapıldı. Birkaç dakika sonra tekrar deneyin.' });
      return true;
    }
    try {
      const body = await readJson(request, { maxBytes: 16_384 });
      if (typeof body.email !== "string" || typeof body.password !== "string"
          || (body.remember !== undefined && typeof body.remember !== "boolean")) {
        sendJson(response, 400, { error: "Giriş bilgilerinin biçimi geçersiz." });
        return true;
      }
      const email = body.email.trim();
      const password = body.password;
      if (!allowLoginAttempt(`login:${email.toLowerCase()}`)) {
        sendJson(response, 429, { error: "Çok fazla giriş denemesi yapıldı. Birkaç dakika sonra tekrar deneyin." });
        return true;
      }
      // Mevcut API istemcileri kullanıcı adıyla da giriş yapabilir.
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

  if (matches(url.pathname === "/api/oturum", "DELETE")) {
    destroySession(readCookie(request, "hf_session"));
    sendJson(response, 200, { ok: true }, { "Set-Cookie": clearSessionCookie() });
    return true;
  }

  if (matches(url.pathname === "/api/oturum/sifre-unuttum", "POST")) {
    if (!allowLoginAttempt(`forgot:${request.socket.remoteAddress || 'local'}`)) {
      sendJson(response, 429, { error: "Çok fazla istek gönderildi. Birkaç dakika sonra tekrar deneyin." });
      return true;
    }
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

  if (matches(url.pathname === "/api/oturum/sifre-sifirla", "POST")) {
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

  if (matches(['/api/pilot-basvurular', '/api/davetler/kontrol', '/api/davetler/kabul'].includes(url.pathname), 'POST')) {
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

  if (allowed.size) return methodNotAllowed();
  const backgroundNotifications = request.method === "GET" && url.pathname === "/api/bildirimler"
    && url.searchParams.get("arkaPlan") === "1";
  const user = await requireUser(request, response, { refreshActivity: !backgroundNotifications });
  if (!user) return true;

  if (matches(url.pathname === '/api/hesap/baslangic-turu', 'POST')) {
    await finishOnboarding(user.id);
    sendJson(response, 200, { onboardingPending: false });
    return true;
  }

  // Yönetim özeti sistem yöneticisine bekleyen işlemlerin sayılarını döndürür.
  if (matches(url.pathname === '/api/yonetim/ozet', 'GET')) {
    if (user.roleCode !== 'sistem_yoneticisi') {
      sendJson(response, 403, { error: 'Yönetim paneli yalnızca sistem yöneticisine açıktır.' });
      return true;
    }
    const { rows: [overview] } = await query(`
      SELECT (SELECT count(*)::int FROM destek_talebi WHERE yanit_zamani IS NULL) AS support,
        (SELECT count(*)::int FROM kontor_paket_talebi WHERE durum = 'bekliyor') AS credits,
        (SELECT count(*)::int FROM pilot_basvuru WHERE hesap_id IS NULL
          AND (davet_bitis IS NULL OR davet_bitis <= now())) AS applications
    `);
    sendJson(response, 200, overview);
    return true;
  }

  const supportPath = '/api/destek-talepleri';
  const supportId = routeId(url.pathname, supportPath);
  const answerId = routeId(url.pathname, supportPath, '/yanit');
  if (matches(url.pathname === supportPath || supportId, 'GET')) {
    try {
      const result = supportId ? { ticket: await getSupportTicket(user, supportId) }
        : await listSupportTickets(user, url.searchParams);
      sendJson(response, 200, result);
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }
  if (matches(url.pathname === supportPath || answerId, 'POST')) {
    const requiredRole = answerId ? 'sistem_yoneticisi' : 'firma_yoneticisi';
    if (user.roleCode !== requiredRole) {
      sendJson(response, 403, { error: 'Bu işlem hesabınızın yetkisine açık değil.' });
      return true;
    }
    if (!answerId && !allowSupportRequest(user.id)) {
      sendJson(response, 429, { error: 'Çok fazla destek isteği gönderdiniz. Birkaç dakika sonra tekrar deneyin.' });
      return true;
    }
    try {
      const body = await readJson(request, { maxBytes: 28_000 });
      const result = answerId ? { ticket: await answerSupportTicket(user, answerId, body) } : await createSupportTicket(user, body);
      sendJson(response, result.created ? 201 : 200, { ticket: result.ticket });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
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
        sendJson(response, 405, { error: 'Bu işlem desteklenmiyor.' }, { Allow: pilotInvite ? 'POST, DELETE' : 'GET' });
      }
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (matches(url.pathname === '/api/kontor', 'GET')) {
    sendJson(response, 200, await getCreditAccount(user, url.searchParams.get('detay') === '1'));
    return true;
  }

  if (matches(url.pathname === '/api/kontor/talepler', 'GET')) {
    try {
      sendJson(response, 200, await listPendingCreditRequests(user));
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.statusCode ? error.message : 'Kontör talepleri alınamadı.' });
    }
    return true;
  }

  if (matches(url.pathname === '/api/kontor/gecmis', 'GET')) {
    try {
      sendJson(response, 200, await listCreditHistory(user, url.searchParams));
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.statusCode ? error.message : 'Kontör geçmişi alınamadı.' });
    }
    return true;
  }

  const creditDecision = url.pathname.match(/^\/api\/kontor\/talepler\/([1-9]\d{0,17})\/karar$/);
  // Paket talebi açma ile yöneticinin onay veya ret kararı aynı kaynak altında işlenir.
  if (matches(url.pathname === '/api/kontor/talepler' || creditDecision, 'POST')) {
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

  if (matches(url.pathname === '/api/hesap/oturumlar', 'GET')) {
    sendJson(response, 200, {
      sessions: listActiveSessions(user.id, readCookie(request, 'hf_session')),
    });
    return true;
  }

  if (matches(url.pathname === '/api/hesap/oturumlar', 'DELETE')) {
    try {
      const result = revokeOtherUserSessions(user.id, readCookie(request, 'hf_session'));
      sendJson(response, 200, { ok: true, ...result });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  const sessionRoute = url.pathname.match(/^\/api\/hesap\/oturumlar\/([A-Za-z0-9_-]{22})$/);
  if (matches(sessionRoute, 'DELETE')) {
    try {
      const result = revokeUserSession(user.id, sessionRoute[1], readCookie(request, 'hf_session'));
      sendJson(response, 200, { ok: true, ...result }, result.current ? { 'Set-Cookie': clearSessionCookie() } : {});
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (matches(url.pathname === "/api/kullanicilar/sifre-sifirlama", "POST")) {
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

  if (matches(url.pathname === "/api/bildirimler", "GET")) {
    try {
      sendJson(response, 200, await listNotifications(user.id));
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  const notificationId = routeId(url.pathname, "/api/bildirimler", "/okundu");
  if (matches(notificationId, "PATCH")) {
    try {
      sendJson(response, 200, { notification: await markNotificationRead(user.id, notificationId) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (matches(url.pathname === "/api/bildirimler/okundu", "POST")) {
    try {
      const updated = await markAllNotificationsRead(user.id);
      sendJson(response, 200, { updated, unreadCount: 0 });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (matches(url.pathname === "/api/istatistik", "GET")) {
    if (!requireInvoiceOperator(user, response)) return true;
    try {
      sendJson(response, 200, await invoiceStatistics(user, url));
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (matches(url.pathname === "/api/yedek", "GET")) {
    if (user.roleCode !== "sistem_yoneticisi") {
      sendJson(response, 403, { error: "Yedek durumu yalnızca sistem yöneticisine açıktır." });
      return true;
    }
    try {
      sendJson(response, 200, { backup: await latestBackup() });
    } catch {
      sendJson(response, 500, { error: "Yedek durumu alınamadı." });
    }
    return true;
  }

  if (matches(url.pathname === "/api/yedek", "POST")) {
    try {
      sendJson(response, 200, { backup: await createBackup(user) });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      sendJson(response, statusCode, { error: statusCode === 500 && !error.statusCode ? "Yedek alınamadı." : error.message });
    }
    return true;
  }

  if (matches(url.pathname === "/api/hesap", "PUT")) {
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

  if (matches(url.pathname === "/api/hesap", "PATCH")) {
    try {
      const body = await readJson(request);
      const updated = await updateDisplayName(user.id, body.adSoyad);
      sendJson(response, 200, { user: updated });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (matches(url.pathname === "/api/islem-kayitlari", "GET")) {
    try {
      sendJson(response, 200, { records: await listUserActions(user.id) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (matches(url.pathname === "/api/kullanicilar", "GET")) {
    try {
      sendJson(response, 200, { users: await listUsers(user) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (matches(url.pathname === "/api/kullanicilar", "POST")) {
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

  // Firma CRUD yolları yalnızca yetkili kullanıcının firma kayıtlarını işler.
  if (matches(url.pathname === "/api/firmalar", "GET")) {
    if (!requireInvoiceOperator(user, response)) return true;
    sendJson(response, 200, { firms: await listFirms(user, url) });
    return true;
  }

  if (matches(url.pathname === "/api/firmalar", "POST")) {
    if (!requireInvoiceOperator(user, response)) return true;
    try {
      sendJson(response, 201, { firm: await createFirm(user, await readJson(request)) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  const fieldFirmId = routeId(url.pathname, "/api/firmalar", "/alanlar");
  if (matches(fieldFirmId, "PUT")) {
    if (!requireInvoiceOperator(user, response)) return true;
    try {
      const body = await readJson(request);
      const fields = await saveFirmFields(user, fieldFirmId, body.fields || body);
      sendJson(response, 200, { fields });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  const firmId = routeId(url.pathname, "/api/firmalar");
  if (matches(firmId, "PUT")) {
    if (!requireInvoiceOperator(user, response)) return true;
    try {
      sendJson(response, 200, { firm: await updateFirm(user, firmId, await readJson(request)) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (matches(firmId, "DELETE")) {
    if (!requireInvoiceOperator(user, response)) return true;
    try {
      sendJson(response, 200, await deleteFirm(user, firmId));
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (matches(url.pathname === "/api/faturalar/ozet", "GET")) {
    if (!requireInvoiceOperator(user, response)) return true;
    sendJson(response, 200, await invoiceStatusCounts(user, url.searchParams.get("tarih")));
    return true;
  }

  if (matches(url.pathname === "/api/faturalar/toplu-kontrol", "GET")) {
    if (!requireInvoiceOperator(user, response)) return true;
    sendJson(response, 200, { invoices: await listBulkCheckInvoices(user) });
    return true;
  }

  if (matches(url.pathname === "/api/faturalar", "GET")) {
    if (!requireInvoiceOperator(user, response)) return true;
    try {
      sendJson(response, 200, { invoices: await listInvoices(user, url) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  // Manuel fatura ve toplu kesim taslakları aynı kayıt yolundan sunucuya ulaşır.
  if (matches(url.pathname === "/api/faturalar", "POST")) {
    if (!requireInvoiceOperator(user, response)) return true;
    try {
      const body = await readJson(request);
      sendJson(response, 201, { invoices: await createInvoices(user, body.invoices) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  const invoiceId = routeId(url.pathname, "/api/faturalar");
  if (matches(invoiceId, "GET")) {
    if (!requireInvoiceOperator(user, response)) return true;
    const [invoice] = await getInvoicesByIds(user, [invoiceId]);
    if (!invoice) sendJson(response, 404, { error: "Düzenlenecek fatura bulunamadı. Faturalar ekranına dönüp kaydı yeniden açın." });
    else sendJson(response, 200, { invoice });
    return true;
  }
  if (matches(invoiceId, "PUT")) {
    if (!requireInvoiceOperator(user, response)) return true;
    try {
      sendJson(response, 200, { invoice: await updateInvoice(user, invoiceId, await readJson(request)) });
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (matches(invoiceId, "DELETE")) {
    if (!requireInvoiceOperator(user, response)) return true;
    try {
      sendJson(response, 200, await deleteInvoice(user, invoiceId));
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
    return true;
  }

  if (matches(url.pathname === "/api/gib/status", "GET")) {
    sendJson(response, 200, gibStatus());
    return true;
  }

  // Yerel taslakları Portal üzerinde oluşturma isteğini GİB işlem modülüne iletir.
  if (matches(url.pathname === "/api/gib/drafts", "POST")) {
    if (!requireInvoiceOperator(user, response)) return true;
    await handleGibDrafts(request, response, user);
    return true;
  }

  if (matches(url.pathname === '/api/gib/issuance-check', 'POST')) {
    if (!requireInvoiceOperator(user, response)) return true;
    await handleGibIssuanceCheck(request, response, user);
    return true;
  }

  if (allowed.size) return methodNotAllowed();
  sendJson(response, 404, { error: "Bulunamadı." });
  return true;
}

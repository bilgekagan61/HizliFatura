// Portal oturumu, taslak aktarımı, kontör kontrolü ve belge durumu sorgusunu yönetir.
import { createFaturaClient } from "fatura";
import { portalDate, toGibPortalInvoice, validateGibDraft } from "./gib-adapter.mjs";
import { createVerifiedGibDraft, verifiedOfficialDocumentNumber } from "./gib-portal.mjs";
import { assertGibCredits, releaseGibCredit, reserveGibCredit } from './credits.mjs';
import { fieldRulesForFirm } from './fields.mjs';
import { createNotification } from './notifications.mjs';
import { blankClosedFields } from '../public/js/fields.js';
import { getFirm, getInvoicesByIds, markInvoiceGib, recordOfficialInvoice } from './records.mjs';
import { readJson, sendJson } from './http.mjs';
import { createRateLimiter } from './security.mjs';

const gibEnvironment = process.env.GIB_PORTAL_ENV === "PROD" ? "PROD" : "TEST";
const gibProductionEnabled = process.env.GIB_ENABLE_PRODUCTION === "true";
const allowGibAttempt = createRateLimiter({ limit: 10 });

function withTimeout(promise, timeoutMs, message) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

async function loginToGib(client, userCode, password) {
  // SDK bu değerleri URL kodlamalı form gövdesine doğrudan yerleştirir.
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

// Seçili faturaları erişim ve kontör açısından doğrular, Portal taslak işlemlerini başlatır.
export async function handleGibDrafts(request, response, user) {
  if (gibEnvironment === "PROD" && !gibProductionEnabled) {
    sendJson(response, 409, { error: "Canlı GİB bağlantısı güvenlik anahtarıyla açılmamış." });
    return;
  }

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
        // Çıkış isteği başarısız olsa bile GİB tarafındaki oturumun süresi dolar.
      }
    }
  }
}

// Portalda onaylanmış belge numarasını sorgular ve yerel fatura durumunu günceller.
export async function handleGibIssuanceCheck(request, response, user) {
  if (!gibProductionEnabled) return sendJson(response, 409, { error: 'Canlı Portal doğrulaması kapalı.' });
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
      try { await withTimeout(client.logout(token), 5_000, 'GİB çıkış zaman aşımı'); } catch { /* Portal oturumunun süresi kendiliğinden dolar. */ }
    }
  }
}

export function gibStatus() {
  return {
    environment: gibEnvironment,
    enabled: gibEnvironment === "TEST" || gibProductionEnabled,
    productionEnabled: gibProductionEnabled,
  };
}

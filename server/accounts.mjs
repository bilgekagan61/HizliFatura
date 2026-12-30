// Kullanıcı hesaplarını, parola özetlerini, rolleri ve oturumları yönetir.
import { cleanName, cleanEmail, nameError, emailError, newPasswordError } from '../public/js/account-validation.js';
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { pool, query, withTransaction } from "./db.mjs";
import { newPasswordLink } from './password-recovery.mjs';
import { createRateLimiter, httpError } from './security.mjs';

const scryptAsync = promisify(scrypt);
const currentScrypt = { N: 16384, r: 8, p: 5 };
const currentMethod = "scrypt-v2";
const sessions = new Map();
export const allowLoginAttempt = createRateLimiter();
const DISPLAY_NAMES = {
  bilge: "Bilge Kağan",
  elif: "Elif Kara",
};

function publicUser(row) {
  const username = row.kullanici_adi || "";
  const adSoyad = typeof row.ad_soyad === "string" ? row.ad_soyad : "";
  return {
    id: String(row.id),
    email: row.eposta || "",
    username,
    adSoyad,
    name: adSoyad || DISPLAY_NAMES[username] || username || row.eposta || "Kullanıcı",
    role: row.rol_ad,
    roleCode: row.rol_id,
    onboardingPending: row.baslangic_turu_bekliyor === true,
  };
}

// Her parola için rastgele salt üretir ve scrypt ile saklanabilir bir özet hesaplar.
export async function hashPassword(password) {
  const salt = randomBytes(16).toString("base64url");
  const hash = (await scryptAsync(password, salt, 64, currentScrypt)).toString("base64url");
  return `${currentMethod}$${salt}$${hash}`;
}

// Saklanan özetin yöntemini doğrular, yeni özeti hesaplayıp sabit zamanlı karşılaştırır.
export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || password.length > 1024) return false;
  const parts = String(stored || "").split("$");
  const [method, salt, hash] = parts;
  if (parts.length !== 3 || ![currentMethod, "scrypt"].includes(method)
      || !/^[A-Za-z0-9_-]{22}$/.test(salt) || !/^[A-Za-z0-9_-]{86}$/.test(hash)) return false;
  const actual = Buffer.from(hash, "base64url");
  const candidate = await scryptAsync(password, salt, actual.length, method === currentMethod ? currentScrypt : { ...currentScrypt, p: 1 });
  return actual.length === candidate.length && timingSafeEqual(actual, candidate);
}

function isSupportedRole(code) {
  return code === 'sistem_yoneticisi' || code === 'firma_yoneticisi';
}

// Fatura işlemlerine yalnızca normal kullanıcı rolüyle giriş yapan hesaplar erişebilir.
export function canOperateInvoices(user) {
  return Boolean(user?.id && user.roleCode === 'firma_yoneticisi');
}

// Süresi dolan veya 30 dakika etkinlik göstermeyen oturumları bellekten kaldırır.
function pruneSessions() {
  const now = Date.now();
  for (const [key, session] of sessions) {
    if (session.expiresAt <= now || now - session.lastSeenAt >= 30 * 60 * 1000) sessions.delete(key);
  }
}

function sessionDevice(userAgent) {
  const agent = String(userAgent || '').slice(0, 512);
  const browser = /Edg(?:e|A|iOS)?\//.test(agent) ? 'Microsoft Edge'
    : /OPR\//.test(agent) ? 'Opera'
    : /(?:Chrome|CriOS)\//.test(agent) ? 'Chrome'
    : /(?:Firefox|FxiOS)\//.test(agent) ? 'Firefox'
    : /Safari\//.test(agent) ? 'Safari' : 'Bilinmeyen tarayıcı';
  const platform = /Android/.test(agent) ? 'Android'
    : /iPhone|iPad|iPod/.test(agent) ? 'iOS / iPadOS'
    : /Windows/.test(agent) ? 'Windows'
    : /Macintosh|Mac OS X/.test(agent) ? 'macOS'
    : /Linux/.test(agent) ? 'Linux' : '';
  return platform ? `${browser} · ${platform}` : browser;
}

// Rastgele oturum belirteci oluşturur ve istemci bilgileriyle sunucu belleğine kaydeder.
export function createSession(user, remember, { userAgent = '', ipAddress = '' } = {}) {
  pruneSessions();
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const maxAgeMs = remember ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
  sessions.set(token, {
    id: randomBytes(16).toString('base64url'),
    userId: user.id,
    createdAt: now,
    expiresAt: now + maxAgeMs,
    lastSeenAt: now,
    device: sessionDevice(userAgent),
    ipAddress: String(ipAddress || '').slice(0, 128),
    remembered: Boolean(remember),
  });
  return { token, maxAgeSeconds: Math.floor(maxAgeMs / 1000) };
}

export function listActiveSessions(userId, currentToken) {
  pruneSessions();
  // Oturum belirteci kimlik doğrulama için kullanılır, bu nedenle istemciye gösterilmez.
  return [...sessions.entries()]
    .filter(([, session]) => String(session.userId) === String(userId))
    .map(([token, session]) => ({
      id: session.id,
      device: session.device,
      ipAddress: session.ipAddress,
      createdAt: new Date(session.createdAt).toISOString(),
      lastActiveAt: new Date(session.lastSeenAt).toISOString(),
      current: token === currentToken,
      remembered: session.remembered,
    }))
    .sort((left, right) => Number(right.current) - Number(left.current)
      || Date.parse(right.lastActiveAt) - Date.parse(left.lastActiveAt));
}

export function destroySession(token) {
  sessions.delete(token);
}

export function revokeUserSession(userId, sessionId, currentToken) {
  pruneSessions();
  for (const [token, session] of sessions) {
    if (String(session.userId) !== String(userId) || session.id !== sessionId) continue;
    sessions.delete(token);
    return { current: token === currentToken };
  }
  // Bulunamayan oturum ile başka kullanıcıya ait oturum için aynı yanıt verilir.
  throw httpError(404, 'Oturum bulunamadı veya zaten kapatılmış.');
}

export function revokeOtherUserSessions(userId, currentToken) {
  pruneSessions();
  const current = sessions.get(currentToken);
  if (!current || String(current.userId) !== String(userId)) {
    throw httpError(401, 'Yeniden giriş yapın.');
  }
  let closedCount = 0;
  for (const [token, session] of sessions) {
    if (String(session.userId) !== String(userId) || token === currentToken) continue;
    sessions.delete(token);
    closedCount += 1;
  }
  return { closedCount };
}

// Çerezdeki belirteci doğrular ve güncel kullanıcı bilgilerini veritabanından getirir.
export async function userFromToken(token, { refreshActivity = true } = {}) {
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now() || Date.now() - session.lastSeenAt >= 30 * 60 * 1000) {
    sessions.delete(token);
    return null;
  }
  const result = await query(`
    SELECT kullanici.id, kullanici.kullanici_adi, kullanici.eposta, kullanici.ad_soyad, kullanici.rol_id,
      kullanici.baslangic_turu_bekliyor, rol.ad AS rol_ad
    FROM kullanici
    JOIN rol ON rol.kod = kullanici.rol_id
    WHERE kullanici.id = $1 AND kullanici.silinme_zamani IS NULL
  `, [session.userId]);
  if (!isSupportedRole(result.rows[0]?.rol_id)) {
    sessions.delete(token);
    return null;
  }
  if (!sessions.has(token)) return null;
  if (refreshActivity) session.lastSeenAt = Date.now();
  return publicUser(result.rows[0]);
}

export function invalidateUserSessions(userId) {
  for (const [token, session] of sessions) {
    if (String(session.userId) === String(userId)) sessions.delete(token);
  }
}

export async function finishOnboarding(userId) {
  await query('UPDATE kullanici SET baslangic_turu_bekliyor = false WHERE id = $1 AND baslangic_turu_bekliyor', [userId]);
}

export async function changePassword(userId, currentPassword, newPassword) {
  const error = newPasswordError(newPassword);
  if (error) throw httpError(400, error);
  const result = await query("SELECT parola_ozeti FROM kullanici WHERE id = $1", [userId]);
  const row = result.rows[0];
  if (!row || !(await verifyPassword(currentPassword, row.parola_ozeti))) {
    const error = new Error("Mevcut parola hatalı.");
    error.statusCode = 400;
    throw error;
  }
  const changed = await query(`UPDATE kullanici SET parola_ozeti = $2,
    sifre_sifirlama_jetonu = NULL, sifre_sifirlama_bitis = NULL, guncellenme = now()
    WHERE id = $1 AND parola_ozeti = $3 RETURNING id`, [userId, await hashPassword(newPassword), row.parola_ozeti]);
  if (!changed.rows.length) throw Object.assign(new Error('Parola değişti. Yeniden giriş yapın.'), { statusCode: 409 });
  invalidateUserSessions(userId);
}

export async function updateDisplayName(userId, rawName) {
  const error = nameError(rawName);
  if (error) throw httpError(400, error);
  const name = cleanName(rawName);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      "UPDATE kullanici SET ad_soyad = $2, guncellenme = now() WHERE id = $1 AND silinme_zamani IS NULL RETURNING id",
      [userId, name],
    );
    if (!updated.rows[0]) {
      const error = new Error("Hesap bulunamadı.");
      error.statusCode = 404;
      throw error;
    }
    await client.query(`
      INSERT INTO islem_kaydi (kullanici_id, islem, varlik_turu, varlik_id, sonuc, ozet)
      VALUES ($1, 'profil_guncelle', 'kullanici', $1, 'basarili', $2)
    `, [userId, `Ad soyad ${name} olarak güncellendi.`]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.statusCode) throw error;
    if (error.code === "23514") {
      const wrapped = new Error("Ad soyad boş olamaz.");
      wrapped.statusCode = 400;
      throw wrapped;
    }
    throw error;
  } finally {
    client.release();
  }
  const result = await query(`
    SELECT kullanici.id, kullanici.kullanici_adi, kullanici.eposta, kullanici.ad_soyad, kullanici.rol_id,
      kullanici.baslangic_turu_bekliyor, rol.ad AS rol_ad
    FROM kullanici
    JOIN rol ON rol.kod = kullanici.rol_id
    WHERE kullanici.id = $1 AND kullanici.silinme_zamani IS NULL
  `, [userId]);
  return publicUser(result.rows[0]);
}

// Giriş bilgilerini doğrular ve gerekiyorsa eski parola özetini günceller.
export async function authenticate(email, password) {
  const login = String(email || "").trim();
  const result = await query(`
    SELECT kullanici.id, kullanici.kullanici_adi, kullanici.eposta, kullanici.ad_soyad, kullanici.parola_ozeti, kullanici.rol_id,
      kullanici.baslangic_turu_bekliyor, rol.ad AS rol_ad
    FROM kullanici
    JOIN rol ON rol.kod = kullanici.rol_id
    WHERE (lower(kullanici.eposta) = lower($1) OR lower(kullanici.kullanici_adi) = lower($1))
      AND kullanici.silinme_zamani IS NULL
    LIMIT 1
  `, [login]);
  const row = result.rows[0];
  // Kayıtlı olmayan hesaplarda da parola özeti hesaplanır.
  // Böylece yanıt süresinden hesabın varlığı anlaşılamaz.
  const verified = await verifyPassword(password, row?.parola_ozeti || `${currentMethod}$${'A'.repeat(22)}$${'A'.repeat(86)}`);
  if (!verified || !isSupportedRole(row?.rol_id)) return null;
  if (row.parola_ozeti.startsWith("scrypt$")) {
    // Eski özet doğrulanırken parola değişmişse yeni parolanın üzerine yazma.
    const upgraded = await query(`
      UPDATE kullanici SET parola_ozeti = $2
      WHERE id = $1 AND parola_ozeti = $3 RETURNING id
    `, [row.id, await hashPassword(password), row.parola_ozeti]);
    if (!upgraded.rows.length) return null;
  }
  return publicUser(row);
}

// İlk hesap kurulumunu ve tek sistem yöneticisi kuralını uygular.
export async function initializeAccounts() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE kullanici IN SHARE ROW EXCLUSIVE MODE");
    const { rows: admins } = await client.query(`
      SELECT id, eposta FROM kullanici WHERE rol_id = 'sistem_yoneticisi'
    `);
    const configuredEmail = cleanEmail(process.env.APP_BOOTSTRAP_ADMIN_EMAIL);
    const created = admins.length === 0;

    if (created) {
      const { rows: [accounts] } = await client.query("SELECT EXISTS (SELECT 1 FROM kullanici) AS present");
      if (accounts.present) throw new Error("Mevcut hesaplar arasında sistem yöneticisi bulunamadı.");
      const defaultEmail = process.env.NODE_ENV === "production" ? "" : "bilge@hizlifatura.local";
      const email = configuredEmail || defaultEmail;
      if (emailError(email)) throw new Error("İlk yönetici için geçerli APP_BOOTSTRAP_ADMIN_EMAIL gerekli.");
      const password = process.env.APP_BOOTSTRAP_PASSWORD;
      const passwordError = newPasswordError(password);
      if (passwordError) throw new Error("APP_BOOTSTRAP_PASSWORD geçersiz. " + passwordError);
      await client.query(`
        INSERT INTO kullanici (kullanici_adi, eposta, parola_ozeti, rol_id)
        VALUES ($1, $2, $3, 'sistem_yoneticisi')
      `, [email === "bilge@hizlifatura.local" ? "bilge" : null, email, await hashPassword(password)]);
    } else if (admins.length > 1) {
      const primary = admins.find(({ eposta }) => configuredEmail && cleanEmail(eposta) === configuredEmail);
      if (!primary) throw new Error("Birden fazla sistem yöneticisi var. Korunacak hesabı APP_BOOTSTRAP_ADMIN_EMAIL ile seçin.");
      await client.query(`
        UPDATE kullanici SET rol_id = 'firma_yoneticisi', guncellenme = now()
        WHERE rol_id = 'sistem_yoneticisi' AND id <> $1
      `, [primary.id]);
      await client.query(`
        UPDATE kullanici
        SET sifre_sifirlama_jetonu = NULL, sifre_sifirlama_bitis = NULL, guncellenme = now()
        WHERE id = $1 AND sifre_sifirlama_jetonu IS NOT NULL
      `, [primary.id]);
    }
    await client.query(`
      UPDATE kullanici SET rol_id = 'firma_yoneticisi', guncellenme = now()
      WHERE rol_id NOT IN ('sistem_yoneticisi', 'firma_yoneticisi')
    `);
    await client.query("DELETE FROM rol WHERE kod NOT IN ('sistem_yoneticisi', 'firma_yoneticisi')");
    await client.query("UPDATE rol SET ad = 'Normal Kullanıcı' WHERE kod = 'firma_yoneticisi' AND ad <> 'Normal Kullanıcı'");
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'rol'::regclass AND conname = 'rol_uygulama_kodu') THEN
          ALTER TABLE rol ADD CONSTRAINT rol_uygulama_kodu CHECK (kod IN ('sistem_yoneticisi', 'firma_yoneticisi'));
        END IF;
      END $$
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS kullanici_tek_sistem_yoneticisi_idx
      ON kullanici (rol_id) WHERE rol_id = 'sistem_yoneticisi'
    `);
    await client.query("COMMIT");
    return created;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function ensureProfileColumn() {
  await query("ALTER TABLE kullanici ADD COLUMN IF NOT EXISTS ad_soyad text");
  await query(`
    UPDATE kullanici
    SET ad_soyad = 'Bilge Kağan', guncellenme = now()
    WHERE kullanici_adi = 'bilge' AND (ad_soyad IS NULL OR btrim(ad_soyad) = '')
  `);
  await query(`
    UPDATE kullanici
    SET ad_soyad = 'Elif Kara', guncellenme = now()
    WHERE kullanici_adi = 'elif' AND (ad_soyad IS NULL OR btrim(ad_soyad) = '')
  `);
  const existing = await query("SELECT 1 FROM pg_constraint WHERE conname = 'kullanici_ad_soyad'");
  if (existing.rowCount) return;
  await query(`
    ALTER TABLE kullanici
      ADD CONSTRAINT kullanici_ad_soyad
      CHECK (ad_soyad IS NULL OR (ad_soyad = btrim(ad_soyad) AND ad_soyad <> ''))
  `);
}

export async function listUsers(actor) {
  if (actor.roleCode !== "sistem_yoneticisi") {
    const error = new Error("Kullanıcı listesini yalnız sistem yöneticisi görebilir.");
    error.statusCode = 403;
    throw error;
  }
  const result = await query(`
    SELECT kullanici.id, kullanici.kullanici_adi, kullanici.eposta, kullanici.ad_soyad, kullanici.rol_id,
      kullanici.baslangic_turu_bekliyor, rol.ad AS rol_ad
    FROM kullanici
    JOIN rol ON rol.kod = kullanici.rol_id
    WHERE kullanici.silinme_zamani IS NULL
    ORDER BY kullanici.id
  `);
  return result.rows.map(publicUser);
}

// Yönetici tarafından açılan hesabı normal kullanıcı rolüyle oluşturur.
export async function createCustomerAccount(actor, input) {
  if (actor.roleCode !== 'sistem_yoneticisi') throw httpError(403, 'Kullanıcı hesabını yalnızca sistem yöneticisi açabilir.');
  const error = nameError(input.name) || emailError(input.email);
  if (error) throw httpError(400, error);
  const name = cleanName(input.name);
  const email = cleanEmail(input.email);
  const { digest, resetPath } = newPasswordLink();
  const unavailablePassword = await hashPassword(randomBytes(32).toString('base64url'));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Davet kabulündeki kilit sırasını kullanarak eşzamanlı işlemlerde tutarlılığı koru.
    await client.query('SELECT id FROM pilot_basvuru WHERE eposta = $1 FOR UPDATE', [email]);
    const { rows: [created] } = await client.query(`
      INSERT INTO kullanici (eposta, ad_soyad, rol_id, parola_ozeti, sifre_sifirlama_jetonu, sifre_sifirlama_bitis, baslangic_turu_bekliyor)
      SELECT $1, $2, 'firma_yoneticisi', $3, $4, now() + interval '48 hours', true
      WHERE NOT EXISTS (SELECT 1 FROM kullanici WHERE lower(eposta) = $1 OR lower(kullanici_adi) = $1)
      ON CONFLICT DO NOTHING RETURNING id, sifre_sifirlama_bitis
    `, [email, name, unavailablePassword, digest]);
    if (!created) throw httpError(409, 'Bu e-posta adresi zaten bir kullanıcı hesabında kayıtlı.');
    await client.query(`UPDATE pilot_basvuru SET hesap_id = $2, davet_ozeti = NULL, davet_bitis = NULL
      WHERE eposta = $1 AND hesap_id IS NULL`, [email, created.id]);
    await client.query(`INSERT INTO islem_kaydi (kullanici_id, islem, varlik_turu, varlik_id, sonuc, ozet)
      VALUES ($1, 'kullanici_hesabi_ac', 'kullanici', $2, 'basarili', 'Normal kullanıcı hesabı oluşturuldu.')`, [actor.id, created.id]);
    await client.query('COMMIT');
    return { email, resetPath, expiresAt: created.sifre_sifirlama_bitis };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Yalnızca normal kullanıcı hesaplarına işlem yapılabilir. Yönetici kendi parolasını tekrar doğrular.
export async function manageCustomerAccount(actor, targetId, action, input) {
  if (actor?.roleCode !== 'sistem_yoneticisi' || String(actor.id) === String(targetId)) {
    throw httpError(403, 'Bu işlem yalnızca normal kullanıcı hesapları için yapılabilir.');
  }
  const deleting = action === 'delete';
  if (!deleting && action !== 'password') throw httpError(400, 'Geçersiz işlem.');
  if (deleting && input.confirmDelete !== true) throw httpError(400, 'Hesabı silmek için onay verin.');
  if (!deleting) {
    const error = newPasswordError(input.newPassword);
    if (error) throw httpError(400, error);
  }
  const { rows: [admin] } = await query(
    "SELECT parola_ozeti FROM kullanici WHERE id = $1 AND rol_id = 'sistem_yoneticisi' AND silinme_zamani IS NULL", [actor.id]);
  if (!admin || !await verifyPassword(input.currentPassword, admin.parola_ozeti)) {
    throw httpError(403, 'Yönetici parolası hatalı.');
  }
  const passwordHash = deleting ? null : await hashPassword(input.newPassword);
  await withTransaction(async (client) => {
    const target = await client.query(`SELECT id FROM kullanici
      WHERE id = $1 AND rol_id = 'firma_yoneticisi' AND silinme_zamani IS NULL FOR UPDATE`, [targetId]);
    if (!target.rows.length) throw httpError(404, 'Kullanıcı bulunamadı.');
    if (deleting) {
      const active = await client.query('SELECT 1 FROM kontor_rezervasyon WHERE kullanici_id = $1 AND bitis > now() LIMIT 1', [targetId]);
      if (active.rows.length) throw httpError(409, 'Devam eden fatura gönderimi tamamlandıktan sonra tekrar deneyin.');
      // Fatura ve işlem geçmişinin bağlı olduğu anahtarı koru, giriş bilgilerini kaldır.
      await client.query(`UPDATE kullanici SET silinme_zamani = now(), guncellenme = now(),
        kullanici_adi = $2, eposta = NULL, ad_soyad = 'Silinmiş kullanıcı', parola_ozeti = 'silindi',
        sifre_sifirlama_jetonu = NULL, sifre_sifirlama_bitis = NULL WHERE id = $1`,
        [targetId, 'silindi-' + randomBytes(16).toString('hex')]);
      await client.query(`UPDATE kontor_paket_talebi SET durum = 'reddedildi', karar_veren = $2, karar_zamani = now()
        WHERE kullanici_id = $1 AND durum = 'bekliyor'`, [targetId, actor.id]);
    } else {
      await client.query(`UPDATE kullanici SET parola_ozeti = $2, guncellenme = now(),
        sifre_sifirlama_jetonu = NULL, sifre_sifirlama_bitis = NULL WHERE id = $1`, [targetId, passwordHash]);
    }
    await client.query(`INSERT INTO islem_kaydi (kullanici_id, islem, varlik_turu, varlik_id, sonuc, ozet)
      VALUES ($1, $2, 'kullanici', $3, 'basarili', $4)`, [actor.id,
      deleting ? 'kullanici_sil' : 'kullanici_parola_degistir', targetId,
      deleting ? 'Yönetici kullanıcı hesabını sildi.' : 'Yönetici kullanıcı parolasını değiştirdi.']);
  });
  invalidateUserSessions(targetId);
}

export function readCookie(request, name) {
  const header = request.headers.cookie || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) {
      try { return decodeURIComponent(rest.join("=")); } catch { return ''; }
    }
  }
  return "";
}

// Oturum çerezini HttpOnly ve yayın ortamına uygun güvenlik seçenekleriyle üretir.
export function sessionCookie(token, maxAgeSeconds) {
  const secure = process.env.APP_ORIGIN?.startsWith('https://') ? '; Secure' : '';
  return `hf_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secure}`;
}

export function clearSessionCookie() {
  return sessionCookie('', 0);
}

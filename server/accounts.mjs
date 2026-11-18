import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { pool, query } from "./db.mjs";

const scryptAsync = promisify(scrypt);
const sessions = new Map();
const loginAttempts = new Map();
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
  };
}

export async function hashPassword(password) {
  const salt = randomBytes(16).toString("base64url");
  const hash = (await scryptAsync(password, salt, 64)).toString("base64url");
  return `scrypt$${salt}$${hash}`;
}

export async function verifyPassword(password, stored) {
  const [method, salt, hash] = String(stored || "").split("$");
  if (method !== "scrypt" || !salt || !hash) return false;
  const actual = Buffer.from(hash, "base64url");
  const candidate = await scryptAsync(password, salt, actual.length);
  return actual.length === candidate.length && timingSafeEqual(actual, candidate);
}

export function canWrite(user) {
  return user?.roleCode !== "goruntuleme";
}

export function allowLoginAttempt(key) {
  const now = Date.now();
  const recent = (loginAttempts.get(key) || []).filter((time) => now - time < 10 * 60 * 1000);
  if (recent.length >= 8) {
    loginAttempts.set(key, recent);
    return false;
  }
  recent.push(now);
  loginAttempts.set(key, recent);
  return true;
}

export function createSession(user, remember) {
  const token = randomBytes(32).toString("base64url");
  const maxAgeMs = remember ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
  sessions.set(token, { userId: user.id, expiresAt: Date.now() + maxAgeMs });
  return { token, maxAgeSeconds: Math.floor(maxAgeMs / 1000) };
}

export function destroySession(token) {
  sessions.delete(token);
}

export async function userFromToken(token) {
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  const result = await query(`
    SELECT kullanici.id, kullanici.kullanici_adi, kullanici.eposta, kullanici.ad_soyad, kullanici.rol_id, rol.ad AS rol_ad
    FROM kullanici
    JOIN rol ON rol.kod = kullanici.rol_id
    WHERE kullanici.id = $1
  `, [session.userId]);
  return result.rows[0] ? publicUser(result.rows[0]) : null;
}

const RESET_MESSAGE = "Bu bilgisayarda sıfırlama bağlantısı oluşturuldu.";

export async function requestPasswordReset(email) {
  const login = String(email || "").trim();
  if (!login) return { message: RESET_MESSAGE };
  const result = await query(`
    SELECT id
    FROM kullanici
    WHERE lower(eposta) = lower($1)
    LIMIT 1
  `, [login]);
  const row = result.rows[0];
  if (!row) return { message: RESET_MESSAGE };
  const token = randomBytes(32).toString("base64url");
  const tokenHash = await hashPassword(token);
  await query(`
    UPDATE kullanici
    SET sifre_sifirlama_jetonu = $2,
        sifre_sifirlama_bitis = now() + interval '30 minutes',
        guncellenme = now()
    WHERE id = $1
  `, [row.id, tokenHash]);
  return { message: RESET_MESSAGE, resetUrl: `reset.html?token=${encodeURIComponent(token)}` };
}

export async function resetPassword(token, newPassword) {
  const nextPassword = String(newPassword || "");
  if (nextPassword.length < 8) {
    const error = new Error("Yeni parola en az 8 karakter olmalıdır.");
    error.statusCode = 400;
    throw error;
  }
  const rawToken = String(token || "");
  if (!rawToken) {
    const error = new Error("Sıfırlama bağlantısı geçersiz veya süresi dolmuş.");
    error.statusCode = 400;
    throw error;
  }
  const result = await query(`
    SELECT id, sifre_sifirlama_jetonu
    FROM kullanici
    WHERE sifre_sifirlama_jetonu IS NOT NULL
      AND sifre_sifirlama_bitis > now()
  `);
  let userId = null;
  for (const row of result.rows) {
    if (await verifyPassword(rawToken, row.sifre_sifirlama_jetonu)) {
      userId = row.id;
      break;
    }
  }
  if (!userId) {
    const error = new Error("Sıfırlama bağlantısı geçersiz veya süresi dolmuş.");
    error.statusCode = 400;
    throw error;
  }
  await query(`
    UPDATE kullanici
    SET parola_ozeti = $2,
        sifre_sifirlama_jetonu = NULL,
        sifre_sifirlama_bitis = NULL,
        guncellenme = now()
    WHERE id = $1
  `, [userId, await hashPassword(nextPassword)]);
}

export async function changePassword(userId, currentPassword, newPassword) {
  const nextPassword = String(newPassword || "");
  if (nextPassword.length < 8) {
    const error = new Error("Yeni parola en az 8 karakter olmalıdır.");
    error.statusCode = 400;
    throw error;
  }
  const result = await query("SELECT parola_ozeti FROM kullanici WHERE id = $1", [userId]);
  const row = result.rows[0];
  if (!row || !(await verifyPassword(String(currentPassword || ""), row.parola_ozeti))) {
    const error = new Error("Mevcut parola hatalı.");
    error.statusCode = 400;
    throw error;
  }
  await query("UPDATE kullanici SET parola_ozeti = $2 WHERE id = $1", [userId, await hashPassword(nextPassword)]);
}

export async function updateDisplayName(userId, rawName) {
  const name = String(rawName ?? "").replace(/\s+/g, " ").trim();
  if (!name) {
    const error = new Error("Ad soyad boş olamaz.");
    error.statusCode = 400;
    throw error;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      "UPDATE kullanici SET ad_soyad = $2, guncellenme = now() WHERE id = $1 RETURNING id",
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
    SELECT kullanici.id, kullanici.kullanici_adi, kullanici.eposta, kullanici.ad_soyad, kullanici.rol_id, rol.ad AS rol_ad
    FROM kullanici
    JOIN rol ON rol.kod = kullanici.rol_id
    WHERE kullanici.id = $1
  `, [userId]);
  return publicUser(result.rows[0]);
}

export async function authenticate(email, password) {
  const login = String(email || "").trim();
  const result = await query(`
    SELECT kullanici.id, kullanici.kullanici_adi, kullanici.eposta, kullanici.ad_soyad, kullanici.parola_ozeti, kullanici.rol_id, rol.ad AS rol_ad
    FROM kullanici
    JOIN rol ON rol.kod = kullanici.rol_id
    WHERE lower(kullanici.eposta) = lower($1) OR lower(kullanici.kullanici_adi) = lower($1)
    LIMIT 1
  `, [login]);
  const row = result.rows[0];
  if (!row || !(await verifyPassword(password, row.parola_ozeti))) return null;
  return publicUser(row);
}

export async function seedBootstrapUsers() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query("SELECT count(*)::int AS count FROM kullanici");
    if (existing.rows[0].count > 0) {
      await client.query("COMMIT");
      return false;
    }
    const password = process.env.APP_BOOTSTRAP_PASSWORD;
    if (!password || password.length < 8) {
      throw new Error("İlk kullanıcılar için .env içinde en az 8 karakterli APP_BOOTSTRAP_PASSWORD gerekli.");
    }
    const passwordHash = await hashPassword(password);
    const accounts = [
      ["bilge", "bilge@hizlifatura.local"],
      ["elif", "elif@hizlifatura.local"],
    ];
    for (const [username, email] of accounts) {
      await client.query(`
        INSERT INTO kullanici (kullanici_adi, eposta, parola_ozeti, rol_id)
        VALUES ($1, $2, $3, 'sistem_yoneticisi')
      `, [username, email, passwordHash]);
    }
    await client.query("COMMIT");
    return true;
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
    SELECT kullanici.id, kullanici.kullanici_adi, kullanici.eposta, kullanici.ad_soyad, kullanici.rol_id, rol.ad AS rol_ad
    FROM kullanici
    JOIN rol ON rol.kod = kullanici.rol_id
    ORDER BY kullanici.id
  `);
  return result.rows.map(publicUser);
}

export function readCookie(request, name) {
  const header = request.headers.cookie || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return "";
}

export function sessionCookie(token, maxAgeSeconds) {
  return `hf_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`;
}

export function clearSessionCookie() {
  return "hf_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0";
}

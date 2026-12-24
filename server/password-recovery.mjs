// Parola belirleme ve sıfırlama bağlantılarının oluşturulmasını ve tek kullanımlık doğrulanmasını sağlar.
import { cleanEmail, emailError, newPasswordError } from '../public/js/account-validation.js';
import { createHash, randomBytes } from "node:crypto";
import { createRateLimiter } from "./security.mjs";

export const PASSWORD_RECOVERY_MESSAGE = "E-posta gönderimi ayarlanmamış. Sıfırlama bağlantısı için sistem yöneticinizle iletişime geçin.";
const allowEmail = createRateLimiter({ limit: 3 });

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

function tokenDigest(token) {
  return `reset-v1:${createHash("sha256").update(token).digest("hex")}`;
}

// Güvenli rastgele belirteç ve veritabanında saklanacak özetini oluşturur.
export function newPasswordLink() {
  const token = randomBytes(32).toString("base64url");
  return { digest: tokenDigest(token), resetPath: `reset.html#token=${token}` };
}

// Hesap kayıtlı olsa da olmasa da aynı genel yanıtı ver.
export function requestPasswordReset(email, { sendLink, withTransaction } = {}) {
  if (!sendLink) return { message: PASSWORD_RECOVERY_MESSAGE };
  const login = cleanEmail(email);
  if (!emailError(login) && allowEmail(login)) {
    // SMTP yanıt süresi hesabın kayıtlı olup olmadığını açığa çıkarmasın.
    void withTransaction(async (client) => {
      const { digest, resetPath } = newPasswordLink();
      const { rows } = await client.query(`
        UPDATE kullanici
        SET sifre_sifirlama_jetonu = $2,
            sifre_sifirlama_bitis = now() + interval '30 minutes',
            guncellenme = now()
        WHERE lower(eposta) = lower($1)
        RETURNING eposta
      `, [login, digest]);
      if (rows.length === 1) await sendLink(rows[0].eposta, resetPath);
    }).catch(() => console.error('Parola sıfırlama e-postası gönderilemedi. SMTP ve veritabanı ayarlarını kontrol edin.'));
  }
  return { delivery: 'email', message: "E-posta adresiniz sistemde kayıtlıysa sıfırlama bağlantısı gönderilecektir." };
}

// Parola sıfırlama bağlantısı oluşturma ve tüketme işlemlerini ortak bağımlılıklarla hazırlar.
export function createPasswordRecovery({ query, hashPassword, verifyPassword, invalidateSessions }) {
  async function issuePasswordReset(actor, email, currentPassword) {
    if (actor?.roleCode !== "sistem_yoneticisi") {
      throw httpError(403, "Sıfırlama bağlantısını yalnızca sistem yöneticisi oluşturabilir.");
    }
    const error = emailError(email);
    if (error) throw httpError(400, error);
    const login = cleanEmail(email);
    const secret = String(currentPassword || "");
    if (!secret || secret.length > 1024) throw httpError(400, "Mevcut parolanızı girin.");

    const admin = await query("SELECT parola_ozeti FROM kullanici WHERE id = $1", [actor.id]);
    if (!admin.rows[0] || !(await verifyPassword(secret, admin.rows[0].parola_ozeti))) {
      throw httpError(403, "Mevcut parola doğrulanamadı.");
    }

    const { digest, resetPath } = newPasswordLink();
    const result = await query(`
      WITH updated AS (
        UPDATE kullanici
        SET sifre_sifirlama_jetonu = $2,
            sifre_sifirlama_bitis = now() + interval '30 minutes',
            guncellenme = now()
        WHERE lower(eposta) = lower($1)
        RETURNING id
      )
      INSERT INTO islem_kaydi (kullanici_id, islem, varlik_turu, varlik_id, sonuc, ozet)
      SELECT $3, 'parola_sifirlama_baglantisi', 'kullanici', id, 'basarili',
             'Yönetici tek kullanımlık parola sıfırlama bağlantısı oluşturdu.'
      FROM updated
      RETURNING varlik_id AS id
    `, [login, digest, actor.id]);
    if (!result.rows.length) throw httpError(404, "Kullanıcı bulunamadı.");
    return { resetPath, expiresInMinutes: 30 };
  }

  async function resetPassword(token, newPassword) {
    const rawToken = String(token || "");
    if (!/^[A-Za-z0-9_-]{43}$/.test(rawToken)) {
      throw httpError(400, "Sıfırlama bağlantısı geçersiz veya süresi dolmuş.");
    }
    const error = newPasswordError(newPassword);
    if (error) throw httpError(400, error);
    const passwordHash = await hashPassword(newPassword);
    // Belirteci geçersiz kılma ve parola değiştirme işlemlerini tek sorguda yap.
    // Böylece eşzamanlı istekler belirteci tekrar kullanamaz veya yeni talebi ezemez.
    const result = await query(`
      WITH updated AS (
        UPDATE kullanici
        SET parola_ozeti = $2,
            sifre_sifirlama_jetonu = NULL,
            sifre_sifirlama_bitis = NULL,
            guncellenme = now()
        WHERE sifre_sifirlama_jetonu = $1
          AND sifre_sifirlama_bitis > now()
        RETURNING id
      )
      INSERT INTO islem_kaydi (kullanici_id, islem, varlik_turu, varlik_id, sonuc, ozet)
      SELECT id, 'parola_sifirla', 'kullanici', id, 'basarili', 'Parola sıfırlandı.'
      FROM updated
      RETURNING kullanici_id AS id
    `, [tokenDigest(rawToken), passwordHash]);
    if (!result.rows.length) {
      throw httpError(400, "Sıfırlama bağlantısı geçersiz veya süresi dolmuş.");
    }
    for (const row of result.rows) invalidateSessions(row.id);
  }

  return { issuePasswordReset, resetPassword };
}

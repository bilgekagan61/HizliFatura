// Yönetici panelinden yeni açılan hesaplar için tek kullanımlık ilk parola bağlantısı.
import { newPasswordError } from '../public/js/account-validation.js';
import { createHash, randomBytes } from 'node:crypto';
import { httpError } from './security.mjs';
import { query } from './db.mjs';

function tokenDigest(token) {
  return `reset-v1:${createHash("sha256").update(token).digest("hex")}`;
}

// Güvenli rastgele belirteç ve veritabanında saklanacak özetini oluşturur.
export function newPasswordLink() {
  const token = randomBytes(32).toString("base64url");
  return { digest: tokenDigest(token), resetPath: `reset.html#token=${token}` };
}

export async function setInitialPassword(token, newPassword, hashPassword) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw httpError(400, 'Parola belirleme bağlantısı geçersiz veya süresi dolmuş.');
  }
  const error = newPasswordError(newPassword);
  if (error) throw httpError(400, error);
  // İlk parola bağlantısı hesapla aynı işlemde 48 saat için oluşturulur.
  // Önceki sürümün 30 dakikalık sıfırlama bağlantıları kabul edilmez.
  const result = await query(`
    WITH updated AS (
      UPDATE kullanici
      SET parola_ozeti = $2, sifre_sifirlama_jetonu = NULL, sifre_sifirlama_bitis = NULL, guncellenme = now()
      WHERE sifre_sifirlama_jetonu = $1 AND sifre_sifirlama_bitis > now()
        AND sifre_sifirlama_bitis = olusturulma + interval '48 hours'
        AND rol_id = 'firma_yoneticisi' AND silinme_zamani IS NULL
      RETURNING id
    )
    INSERT INTO islem_kaydi (kullanici_id, islem, varlik_turu, varlik_id, sonuc, ozet)
    SELECT id, 'ilk_parola', 'kullanici', id, 'basarili', 'İlk parola belirlendi.' FROM updated
    RETURNING kullanici_id AS id
  `, [tokenDigest(token), await hashPassword(newPassword)]);
  if (!result.rows.length) throw httpError(400, 'Parola belirleme bağlantısı geçersiz veya süresi dolmuş.');
}

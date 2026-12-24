// Kullanıcıya ait bildirimleri oluşturur, listeler ve okundu durumunu günceller.
import { query } from "./db.mjs";

const TYPES = new Set(["bilgi", "uyari", "basari", "hata"]);

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function requiredText(value, field) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) throw new Error(`${field} boş olamaz.`);
  return text;
}

function notificationRow(row) {
  return {
    id: String(row.id),
    tur: row.tur,
    baslik: row.baslik,
    mesaj: row.mesaj,
    baglanti: row.baglanti,
    okundu: Boolean(row.okundu),
    olusturulma: row.olusturulma,
  };
}

// Belirtilen kullanıcı için bildirim oluşturur ve varsa ilgili işlem bağlantısını saklar.
export async function createNotification({ userId, tur, baslik, mesaj, baglanti = null }, client = null) {
  const normalizedUserId = String(userId ?? "");
  const normalizedType = String(tur ?? "").trim();
  if (!/^\d+$/.test(normalizedUserId)) throw new Error("Bildirim kullanıcısı geçersiz.");
  if (!TYPES.has(normalizedType)) throw new Error("Bildirim türü geçersiz.");
  const link = baglanti == null ? null : requiredText(baglanti, "Bildirim bağlantısı");
  const runner = client || { query };
  const result = await runner.query(`
    INSERT INTO bildirim (kullanici_id, tur, baslik, mesaj, baglanti)
    VALUES ($1, $2, $3, $4, $5)
    RETURNING id, tur, baslik, mesaj, baglanti, okundu, olusturulma
  `, [
    normalizedUserId,
    normalizedType,
    requiredText(baslik, "Bildirim başlığı"),
    requiredText(mesaj, "Bildirim mesajı"),
    link,
  ]);
  return notificationRow(result.rows[0]);
}

export async function listNotifications(userId) {
  const [listed, unread] = await Promise.all([
    query(`
      SELECT id, tur, baslik, mesaj, baglanti, okundu, olusturulma
      FROM bildirim
      WHERE kullanici_id = $1
      ORDER BY olusturulma DESC, id DESC
      LIMIT 20
    `, [userId]),
    query(`
      SELECT count(*)::int AS count
      FROM bildirim
      WHERE kullanici_id = $1
        AND okundu = false
    `, [userId]),
  ]);
  return {
    notifications: listed.rows.map(notificationRow),
    unreadCount: unread.rows[0]?.count || 0,
  };
}

// Yalnızca kullanıcının kendi bildirimini okundu olarak işaretler.
export async function markNotificationRead(userId, id) {
  const notificationId = String(id ?? "");
  if (!/^\d+$/.test(notificationId)) throw httpError(404, "Bildirim bulunamadı.");
  const result = await query(`
    UPDATE bildirim
    SET okundu = true,
        okunma_zamani = COALESCE(okunma_zamani, now())
    WHERE id = $1
      AND kullanici_id = $2
    RETURNING id, tur, baslik, mesaj, baglanti, okundu, olusturulma
  `, [notificationId, userId]);
  if (!result.rows[0]) throw httpError(404, "Bildirim bulunamadı.");
  return notificationRow(result.rows[0]);
}

export async function markAllNotificationsRead(userId) {
  const result = await query(`
    UPDATE bildirim
    SET okundu = true,
        okunma_zamani = now()
    WHERE kullanici_id = $1
      AND okundu = false
  `, [userId]);
  return result.rowCount || 0;
}

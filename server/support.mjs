// Kullanıcı destek taleplerini ve sistem yöneticisinin verdiği yanıtları yönetir.
import { query, withTransaction } from './db.mjs';
import { createNotification } from './notifications.mjs';
import { httpError } from './security.mjs';

const PAGE_SIZE = 20;
const ticketSelect = `
  SELECT t.*, coalesce(k.ad_soyad, k.kullanici_adi, k.eposta) AS gonderen_ad, k.eposta
  FROM destek_talebi t JOIN kullanici k ON k.id = t.kullanici_id
`;

function ticketView(row) {
  return {
    id: String(row.id),
    subject: row.konu,
    message: row.mesaj,
    answer: row.yanit,
    createdAt: row.olusturulma,
    answeredAt: row.yanit_zamani,
    requesterName: row.gonderen_ad,
    requesterEmail: row.eposta,
  };
}

function description(value, minimum, field) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < minimum || text.length > 4_000 || text.includes('\0')) {
    throw httpError(400, `${field} ${minimum} ile 4000 karakter arasında olmalıdır.`);
  }
  return text;
}

// Yöneticiye talep listesini, normal kullanıcıya kendi taleplerini getirir.
export async function listSupportTickets(user, filters) {
  const before = filters.get('onceki');
  const status = filters.get('durum') || '';
  if (before && (!/^[1-9]\d{0,18}$/.test(before) || BigInt(before) > 9223372036854775807n)) {
    throw httpError(400, 'Talep sayfası geçersiz.');
  }
  if (!['', 'acik', 'yanitlandi'].includes(status)) throw httpError(400, 'Talep durumu geçersiz.');
  const owner = user.roleCode === 'sistem_yoneticisi' ? null : user.id;
  const open = status ? status === 'acik' : null;
  const { rows } = await query(`
    ${ticketSelect}
    WHERE ($1::bigint IS NULL OR t.kullanici_id = $1)
      AND ($2::bigint IS NULL OR t.id < $2)
      AND ($3::boolean IS NULL OR (t.yanit_zamani IS NULL) = $3)
    ORDER BY t.id DESC LIMIT $4
  `, [owner, before || null, open, PAGE_SIZE + 1]);
  const tickets = rows.slice(0, PAGE_SIZE).map(ticketView);
  return { tickets, nextBefore: rows.length > PAGE_SIZE ? tickets.at(-1).id : null };
}

export async function getSupportTicket(user, id) {
  const owner = user.roleCode === 'sistem_yoneticisi' ? null : user.id;
  const { rows: [ticket] } = await query(`
    ${ticketSelect} WHERE t.id = $1 AND ($2::bigint IS NULL OR t.kullanici_id = $2)
  `, [id, owner]);
  if (!ticket) throw httpError(404, 'Destek talebi bulunamadı.');
  return ticketView(ticket);
}

// Konu ve açıklamayı doğrulayıp destek talebini kaydeder.
export async function createSupportTicket(user, input) {
  if (user.roleCode !== 'firma_yoneticisi') throw httpError(403, 'Bu ekrandan normal kullanıcı hesapları destek talebi açabilir.');
  const subject = typeof input.subject === 'string' ? input.subject.trim().replace(/\s+/g, ' ') : '';
  if (subject.length < 3 || subject.length > 120 || subject.includes('\0')) {
    throw httpError(400, 'Konu 3 ile 120 karakter arasında olmalıdır.');
  }
  const message = description(input.message, 10, 'Açıklama');
  const requestKey = input.requestKey;
  if (typeof requestKey !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requestKey)) {
    throw httpError(400, 'Talep anahtarı geçersiz. Sayfayı yenileyip tekrar deneyin.');
  }

  return withTransaction(async (client) => {
    const { rows: [ticket] } = await client.query(`
      INSERT INTO destek_talebi (kullanici_id, istek_anahtari, konu, mesaj)
      VALUES ($1, $2, $3, $4) ON CONFLICT (kullanici_id, istek_anahtari) DO NOTHING RETURNING *
    `, [user.id, requestKey, subject, message]);
    if (!ticket) {
      const { rows: [saved] } = await client.query('SELECT * FROM destek_talebi WHERE kullanici_id = $1 AND istek_anahtari = $2', [user.id, requestKey]);
      if (saved?.konu !== subject || saved.mesaj !== message) throw httpError(409, 'Bu istek anahtarı başka bir destek talebine ait.');
      return { ticket: ticketView(saved), created: false };
    }
    const { rows: [admin] } = await client.query("SELECT id FROM kullanici WHERE rol_id = 'sistem_yoneticisi'");
    if (!admin) throw httpError(503, 'Destek talepleri şu anda alınamıyor.');
    await createNotification({
      userId: admin.id,
      tur: 'bilgi',
      baslik: 'Yeni destek talebi',
      mesaj: `${user.name || user.email || 'Bir kullanıcı'} bir destek talebi açtı.`,
      baglanti: `account.html?talep=${ticket.id}#destek-talepleri`,
    }, client);
    return { ticket: ticketView(ticket), created: true };
  });
}

// Yönetici yanıtını kaydeder ve talep sahibine bildirim gönderir.
export async function answerSupportTicket(user, id, input) {
  if (user.roleCode !== 'sistem_yoneticisi') throw httpError(403, 'Destek talebini yalnızca yönetici yanıtlayabilir.');
  const answer = description(input.answer, 2, 'Yanıt');
  return withTransaction(async (client) => {
    const { rows: [ticket] } = await client.query(`
      UPDATE destek_talebi SET yanit = $2, yanitlayan_id = $3, yanit_zamani = now()
      WHERE id = $1 AND yanit_zamani IS NULL RETURNING *
    `, [id, answer, user.id]);
    if (!ticket) {
      const { rows: [saved] } = await client.query('SELECT * FROM destek_talebi WHERE id = $1', [id]);
      if (!saved) throw httpError(404, 'Destek talebi bulunamadı.');
      if (saved.yanit !== answer) throw httpError(409, 'Bu destek talebi daha önce yanıtlandı.');
      return ticketView(saved);
    }
    await createNotification({
      userId: ticket.kullanici_id,
      tur: 'bilgi',
      baslik: 'Destek talebiniz yanıtlandı',
      mesaj: 'Yönetici yanıtını Destek Talepleri bölümünden okuyabilirsiniz.',
      baglanti: `account.html?talep=${ticket.id}#destek-talepleri`,
    }, client);
    return ticketView(ticket);
  });
}

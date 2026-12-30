// Kontör paket talepleri, bakiye hareketleri ve GİB taslak ücretlendirmesini yönetir.
import { randomUUID } from 'node:crypto';
import { pool, query, withTransaction } from './db.mjs';
import { firmAccess } from './firm-access.mjs';
import { createNotification } from './notifications.mjs';
import { isInvoiceDate } from './record-map.mjs';
import { httpError } from './security.mjs';

export const CREDIT_PACKAGES = [
  { code: 'baslangic', name: 'Başlangıç', quantity: 100 },
  { code: 'standart', name: 'Standart', quantity: 500 },
  { code: 'yogun', name: 'Yoğun', quantity: 1000 },
];

function packageView(row) {
  return { id: row.id, code: row.paket, quantity: row.adet, status: row.durum,
    createdAt: row.olusturulma, decidedAt: row.karar_zamani, ...(row.eposta ? { email: row.eposta } : {}) };
}

export async function listPendingCreditRequests(user) {
  if (user.roleCode !== 'sistem_yoneticisi') throw httpError(403, 'Kontör taleplerini yalnızca sistem yöneticisi görebilir.');
  const { rows } = await query(`SELECT t.*, coalesce(k.eposta, k.kullanici_adi) AS eposta FROM kontor_paket_talebi t
    JOIN kullanici k ON k.id = t.kullanici_id WHERE t.durum = 'bekliyor' ORDER BY t.id LIMIT 100`);
  return { packages: CREDIT_PACKAGES, pending: rows.map(packageView) };
}

// Tamamlanan paket taleplerini ve gerçek bakiye hareketlerini yöneticiye tarih sırasıyla gösterir.
export async function listCreditHistory(user, filters) {
  if (user.roleCode !== 'sistem_yoneticisi') throw httpError(403, 'Kontör geçmişini yalnızca sistem yöneticisi görebilir.');
  const userId = filters.get('kullaniciId') || null;
  const type = filters.get('tur') || null;
  const before = filters.get('onceki');
  const start = filters.get('baslangic') || null;
  const end = filters.get('bitis') || null;
  const limit = filters.get('limit') || '50';
  const isId = (value) => /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
  if (userId && !isId(userId)) throw httpError(400, 'Kullanıcı seçimi geçersiz.');
  if (type && !['yukleme', 'kullanim', 'red', 'paket'].includes(type)) throw httpError(400, 'Kontör işlem türü geçersiz.');
  if ((start && !isInvoiceDate(start)) || (end && !isInvoiceDate(end))) throw httpError(400, 'Geçerli bir tarih girin.');
  if (start && end && start > end) throw httpError(400, 'Başlangıç tarihi bitiş tarihinden sonra olamaz.');
  if (!/^\d{1,2}$/.test(limit) || Number(limit) < 1 || Number(limit) > 50) throw httpError(400, 'Kontör geçmişi sayfa boyutu geçersiz.');
  const [timestamp, source, id, extra] = before ? before.split('|') : [];
  if (before && (extra !== undefined || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(timestamp)
      || !Number.isFinite(Date.parse(timestamp)) || new Date(timestamp).toISOString().slice(0, 19) !== timestamp.slice(0, 19)
      || !['hareket', 'talep'].includes(source) || !isId(id))) {
    throw httpError(400, 'Kontör geçmişi sayfası geçersiz.');
  }
  const pageSize = Number(limit);
  const { rows } = await query(`WITH gecmis AS (
    SELECT h.id, h.kullanici_id, h.olusturulma AS zaman, 'hareket'::text AS kaynak,
      CASE WHEN h.miktar > 0 THEN 'yukleme' ELSE 'kullanim' END AS tur,
      h.miktar, t.paket, t.adet AS talep_adet, h.fatura_id
    FROM kontor_hareket h LEFT JOIN kontor_paket_talebi t ON t.id = h.paket_talebi_id
    UNION ALL
    SELECT t.id, t.kullanici_id, coalesce(t.karar_zamani, t.olusturulma), 'talep',
      'red', 0, t.paket, t.adet, NULL::bigint
    FROM kontor_paket_talebi t WHERE t.durum = 'reddedildi'
  ) SELECT g.*, coalesce(nullif(k.ad_soyad, ''), k.kullanici_adi, k.eposta) AS ad,
      CASE WHEN k.silinme_zamani IS NULL THEN coalesce(k.eposta, k.kullanici_adi) END AS eposta,
      to_char(g.zaman AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time
    FROM gecmis g JOIN kullanici k ON k.id = g.kullanici_id
    WHERE ($1::bigint IS NULL OR g.kullanici_id = $1)
      AND ($2::text IS NULL OR g.tur = $2 OR ($2 = 'paket' AND g.tur IN ('yukleme', 'red')))
      AND ($3::timestamptz IS NULL OR (g.zaman, g.kaynak, g.id) < ($3::timestamptz, $4::text, $5::bigint))
      AND ($7::date IS NULL OR g.zaman >= ($7::date::timestamp AT TIME ZONE 'Europe/Istanbul'))
      AND ($8::date IS NULL OR g.zaman < (($8::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul'))
    ORDER BY g.zaman DESC, g.kaynak DESC, g.id DESC LIMIT $6`,
  [userId, type, timestamp || null, source || null, id || null, pageSize + 1, start, end]);
  const page = rows.slice(0, pageSize);
  const last = page.at(-1);
  return {
    entries: page.map((row) => ({
      id: `${row.kaynak}:${row.id}`, userId: String(row.kullanici_id), name: row.ad || row.eposta || 'Kullanıcı',
      email: row.eposta || '', type: row.tur, amount: Number(row.miktar), packageCode: row.paket,
      requestedQuantity: row.talep_adet, invoiceId: row.fatura_id, createdAt: row.zaman,
    })),
    nextBefore: rows.length > pageSize ? `${last.cursor_time}|${last.kaynak}|${last.id}` : null,
  };
}

// Kullanıcının kontör bakiyesini ve istenirse hareket ve paket geçmişini hesaplar.
export async function getCreditAccount(user, detailed) {
  const summary = await query('SELECT coalesce(sum(miktar), 0)::bigint AS balance FROM kontor_hareket WHERE kullanici_id = $1', [user.id]);
  const balance = Number(summary.rows[0].balance);
  if (!detailed) return { balance };
  const [requests, dailyUsage, pending] = await Promise.all([
    query(`SELECT * FROM kontor_paket_talebi WHERE kullanici_id = $1 ORDER BY id DESC LIMIT 20`, [user.id]),
    query(`WITH gunler AS (
        SELECT generate_series(
          (now() AT TIME ZONE 'Europe/Istanbul')::date - 6,
          (now() AT TIME ZONE 'Europe/Istanbul')::date,
          interval '1 day'
        )::date AS gun
      )
      SELECT to_char(gunler.gun, 'YYYY-MM-DD') AS gun, coalesce(-sum(h.miktar), 0)::bigint AS kullanilan
      FROM gunler
      LEFT JOIN kontor_hareket h ON h.kullanici_id = $1
        AND h.miktar < 0
        AND (h.olusturulma AT TIME ZONE 'Europe/Istanbul')::date = gunler.gun
      GROUP BY gunler.gun ORDER BY gunler.gun DESC`, [user.id]),
    user.roleCode === 'sistem_yoneticisi' ? listPendingCreditRequests(user) : null,
  ]);
  return { balance, packages: CREDIT_PACKAGES, requests: requests.rows.map(packageView),
    dailyUsage: dailyUsage.rows.map((row) => ({ day: row.gun, used: Number(row.kullanilan) })),
    ...(pending ? { pending: pending.pending } : {}) };
}

// Seçilen paket için bekleyen talep oluşturur ve yöneticiye bildirim gönderir.
export async function requestCreditPackage(user, code) {
  if (user.roleCode !== 'firma_yoneticisi') throw httpError(403, 'Kontör paketlerini yalnızca normal kullanıcılar talep edebilir.');
  const selected = CREDIT_PACKAGES.find((pack) => pack.code === code);
  if (!selected) throw httpError(400, 'Geçerli bir kontör paketi seçin.');
  return withTransaction(async (client) => {
    await lockCreditAccount(client, user.id);
    const { rows: [request] } = await client.query(`
      INSERT INTO kontor_paket_talebi (kullanici_id, paket, adet) VALUES ($1, $2, $3)
      ON CONFLICT (kullanici_id) WHERE durum = 'bekliyor' DO NOTHING RETURNING *
    `, [user.id, selected.code, selected.quantity]);
    if (!request) throw httpError(409, 'Onay bekleyen bir paket talebiniz var.');

    const { rows: [admin] } = await client.query("SELECT id FROM kullanici WHERE rol_id = 'sistem_yoneticisi'");
    if (!admin) throw httpError(503, 'Kontör talebini değerlendirecek yönetici bulunamadı.');
    const requester = user.name || user.email || 'Bir kullanıcı';
    await createNotification({
      userId: admin.id,
      tur: 'bilgi',
      baslik: 'Yeni kontör talebi',
      mesaj: `${requester}, ${selected.name} paketi için ${selected.quantity} kontör talep etti.`,
      baglanti: 'account.html#kontor-talepleri',
    }, client);
    if (String(admin.id) !== String(user.id)) {
      await createNotification({
        userId: user.id,
        tur: 'bilgi',
        baslik: 'Kontör talebiniz alındı',
        mesaj: `${selected.name} paketi için ${selected.quantity} kontör talebiniz yönetici onayı bekliyor.`,
        baglanti: 'account.html#kontorlerim',
      }, client);
    }
    return packageView(request);
  });
}

// Yönetici kararını kaydeder, onay durumunda paket kontörlerini bakiye hareketine işler.
export async function decideCreditPackage(user, id, decision) {
  if (user.roleCode !== 'sistem_yoneticisi') throw httpError(403, 'Paket taleplerini yalnızca sistem yöneticisi değerlendirebilir.');
  if (!['onay', 'red'].includes(decision)) throw httpError(400, 'Geçerli bir karar seçin.');
  const approved = decision === 'onay';
  const status = approved ? 'onaylandi' : 'reddedildi';
  return withTransaction(async (client) => {
    const result = await client.query(`UPDATE kontor_paket_talebi SET durum = $2, karar_veren = $3, karar_zamani = now()
      WHERE id = $1 AND durum = 'bekliyor' RETURNING *`, [id, status, user.id]);
    const row = result.rows[0];
    if (!row) {
      const existing = await client.query('SELECT * FROM kontor_paket_talebi WHERE id = $1', [id]);
      if (existing.rows[0]?.durum === status) return packageView(existing.rows[0]);
      throw httpError(409, 'Bu talep artık beklemede değil.');
    }
    if (approved) await client.query(`INSERT INTO kontor_hareket (kullanici_id, miktar, paket_talebi_id)
      VALUES ($1, $2, $3)`, [row.kullanici_id, row.adet, row.id]);
    const packageName = CREDIT_PACKAGES.find(({ code }) => code === row.paket)?.name || row.paket;
    await createNotification({
      userId: row.kullanici_id,
      tur: approved ? 'basari' : 'uyari',
      baslik: approved ? 'Kontör talebiniz onaylandı' : 'Kontör talebiniz reddedildi',
      mesaj: approved ? `${packageName} paketinden ${row.adet} kontör hesabınıza eklendi.` : `${packageName} paketi için ${row.adet} kontör talebiniz reddedildi.`,
      baglanti: 'account.html#kontorlerim',
    }, client);
    return packageView(row);
  });
}

// Ayrılan kontörleri hesaba katarak kullanılabilir bakiyeyi belirler.
async function availableCredits(client, userId) {
  const { rows: [row] } = await client.query(`SELECT
    (SELECT coalesce(sum(miktar), 0) FROM kontor_hareket WHERE kullanici_id = $1)
    - (SELECT count(*) FROM kontor_rezervasyon WHERE kullanici_id = $1 AND bitis > now()) AS available`, [userId]);
  return Number(row.available);
}

function insufficientCredits(required) {
  return httpError(402, `Bu gönderim için ${required} kullanılabilir kontör gerekli. Hesabım → Kontörlerim bölümünden paket talep edin.`);
}

export async function assertGibCredits(userId, required) {
  if (await availableCredits(pool, userId) < required) throw insufficientCredits(required);
}

async function lockCreditAccount(client, userId) {
  const account = await client.query('SELECT id FROM kullanici WHERE id = $1 AND silinme_zamani IS NULL FOR NO KEY UPDATE', [userId]);
  if (!account.rows.length) throw httpError(403, 'Hesap artık etkin değil.');
}

// Eşzamanlı canlı Portal işlemlerinin aynı kontörü kullanmasını önlemek için kontör ayırır.
export async function reserveGibCredit(userId, invoiceId, firmId) {
  const key = randomUUID();
  return withTransaction(async (client) => {
    await lockCreditAccount(client, userId);
    if (await availableCredits(client, userId) < 1) throw insufficientCredits(1);
    const saved = await client.query(`INSERT INTO kontor_rezervasyon (fatura_id, kullanici_id, anahtar, bitis)
      SELECT f.id, $1, $4, now() + interval '3 minutes' FROM fatura f
      WHERE f.id = $2 AND f.kesen_firma_id = $3 AND f.durum_kod = 'hazir' AND ${firmAccess('f.kesen_firma_id', '$1')}
      ON CONFLICT (fatura_id) DO UPDATE SET kullanici_id = EXCLUDED.kullanici_id, anahtar = EXCLUDED.anahtar, bitis = EXCLUDED.bitis
      WHERE kontor_rezervasyon.bitis <= now()`, [userId, invoiceId, firmId, key]);
    if (!saved.rowCount) throw httpError(409, 'Fatura artık hazır değil veya başka bir gönderimde işleniyor.');
    return key;
  });
}

// Taslak oluşturma tamamlanamadığında ayrılan kontörü serbest bırakır.
export async function releaseGibCredit(userId, invoiceId, key) {
  await query('DELETE FROM kontor_rezervasyon WHERE kullanici_id = $1 AND fatura_id = $2 AND anahtar = $3', [userId, invoiceId, key]);
}

// Doğrulanan canlı GİB taslağı için kontör hareketini kaydeder.
export async function chargeGibDraft(client, userId, invoiceId, portalId, key) {
  await lockCreditAccount(client, userId);
  const consumed = await client.query(`DELETE FROM kontor_rezervasyon
    WHERE kullanici_id = $1 AND fatura_id = $2 AND anahtar = $3 AND bitis > now()`, [userId, invoiceId, key]);
  if (!consumed.rowCount) throw httpError(409, 'Kontör ayırma süresi doldu. Tekrar göndermeden önce Portalı kontrol edin.');
  const created = await client.query(`INSERT INTO kontor_hareket (kullanici_id, miktar, fatura_id, portal_ettn)
    SELECT $1, -1, $2, $3 WHERE (SELECT coalesce(sum(miktar), 0) FROM kontor_hareket WHERE kullanici_id = $1) >= 1
    ON CONFLICT DO NOTHING RETURNING id`, [userId, invoiceId, portalId.toLowerCase()]);
  if (!created.rowCount) throw httpError(409, 'Bu fatura veya Portal belgesi için kontör hareketi zaten kaydedilmiş.');
}

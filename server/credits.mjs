import { randomUUID } from 'node:crypto';
import { pool, query } from './db.mjs';
import { firmAccess } from './firm-access.mjs';
import { localInvoiceNumber } from './record-map.mjs';
import { httpError } from './security.mjs';

export const CREDIT_PACKAGES = [
  { code: 'baslangic', name: 'Başlangıç', quantity: 100 },
  { code: 'standart', name: 'Standart', quantity: 500 },
  { code: 'yogun', name: 'Yoğun', quantity: 1000 },
];

async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function packageView(row) {
  return { id: row.id, code: row.paket, quantity: row.adet, status: row.durum,
    createdAt: row.olusturulma, decidedAt: row.karar_zamani, ...(row.eposta ? { email: row.eposta } : {}) };
}

export async function getCreditAccount(user, detailed) {
  const summary = await query('SELECT coalesce(sum(miktar), 0)::bigint AS balance FROM kontor_hareket WHERE kullanici_id = $1', [user.id]);
  const balance = Number(summary.rows[0].balance);
  if (!detailed) return { balance };
  const [requests, movements, pending] = await Promise.all([
    query(`SELECT * FROM kontor_paket_talebi WHERE kullanici_id = $1 ORDER BY id DESC LIMIT 20`, [user.id]),
    query(`SELECT h.miktar, h.olusturulma, h.fatura_id, f.fatura_tarihi, f.resmi_belge_no, t.paket
      FROM kontor_hareket h LEFT JOIN fatura f ON f.id = h.fatura_id
      LEFT JOIN kontor_paket_talebi t ON t.id = h.paket_talebi_id
      WHERE h.kullanici_id = $1 ORDER BY h.id DESC LIMIT 30`, [user.id]),
    user.roleCode === 'sistem_yoneticisi' ? query(`SELECT t.*, k.eposta FROM kontor_paket_talebi t
      JOIN kullanici k ON k.id = t.kullanici_id WHERE t.durum = 'bekliyor' ORDER BY t.id LIMIT 100`) : null,
  ]);
  return { balance, packages: CREDIT_PACKAGES, requests: requests.rows.map(packageView),
    movements: movements.rows.map((row) => ({
      delta: row.miktar, date: row.olusturulma, documentNumber: row.resmi_belge_no, packageCode: row.paket,
      localNumber: row.fatura_id ? localInvoiceNumber(row.fatura_id, row.fatura_tarihi) : null,
    })),
    ...(pending ? { pending: pending.rows.map(packageView) } : {}) };
}

export async function requestCreditPackage(user, code) {
  const selected = CREDIT_PACKAGES.find((pack) => pack.code === code);
  if (!selected) throw httpError(400, 'Geçerli bir kontör paketi seçin.');
  const result = await query(`INSERT INTO kontor_paket_talebi (kullanici_id, paket, adet) VALUES ($1, $2, $3)
    ON CONFLICT (kullanici_id) WHERE durum = 'bekliyor' DO NOTHING RETURNING *`, [user.id, selected.code, selected.quantity]);
  if (!result.rows.length) throw httpError(409, 'Onay bekleyen bir paket talebiniz var.');
  return packageView(result.rows[0]);
}

export async function decideCreditPackage(user, id, decision) {
  if (user.roleCode !== 'sistem_yoneticisi') throw httpError(403, 'Paket taleplerini yalnızca sistem yöneticisi değerlendirebilir.');
  if (!['onay', 'red'].includes(decision)) throw httpError(400, 'Geçerli bir karar seçin.');
  const status = decision === 'onay' ? 'onaylandi' : 'reddedildi';
  return transaction(async (client) => {
    const result = await client.query(`UPDATE kontor_paket_talebi SET durum = $2, karar_veren = $3, karar_zamani = now()
      WHERE id = $1 AND durum = 'bekliyor' RETURNING *`, [id, status, user.id]);
    const row = result.rows[0];
    if (!row) {
      const existing = await client.query('SELECT * FROM kontor_paket_talebi WHERE id = $1', [id]);
      if (existing.rows[0]?.durum === status) return packageView(existing.rows[0]);
      throw httpError(409, 'Bu talep artık beklemede değil.');
    }
    if (decision === 'onay') await client.query(`INSERT INTO kontor_hareket (kullanici_id, miktar, paket_talebi_id)
      VALUES ($1, $2, $3)`, [row.kullanici_id, row.adet, row.id]);
    return packageView(row);
  });
}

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
  await client.query('SELECT id FROM kullanici WHERE id = $1 FOR NO KEY UPDATE', [userId]);
}

export async function reserveGibCredit(userId, invoiceId, firmId) {
  const key = randomUUID();
  return transaction(async (client) => {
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

export async function releaseGibCredit(userId, invoiceId, key) {
  await query('DELETE FROM kontor_rezervasyon WHERE kullanici_id = $1 AND fatura_id = $2 AND anahtar = $3', [userId, invoiceId, key]);
}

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

import { pool, query } from './db.mjs';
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
    query(`SELECT h.miktar, h.olusturulma, f.resmi_belge_no, t.paket
      FROM kontor_hareket h LEFT JOIN fatura f ON f.id = h.fatura_id
      LEFT JOIN kontor_paket_talebi t ON t.id = h.paket_talebi_id
      WHERE h.kullanici_id = $1 ORDER BY h.id DESC LIMIT 30`, [user.id]),
    user.roleCode === 'sistem_yoneticisi' ? query(`SELECT t.*, k.eposta FROM kontor_paket_talebi t
      JOIN kullanici k ON k.id = t.kullanici_id WHERE t.durum = 'bekliyor' ORDER BY t.id LIMIT 100`) : null,
  ]);
  return { balance, packages: CREDIT_PACKAGES, requests: requests.rows.map(packageView),
    movements: movements.rows.map((row) => ({ delta: row.miktar, date: row.olusturulma, documentNumber: row.resmi_belge_no, packageCode: row.paket })),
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

export async function recordOfficialInvoice(invoice, documentNumber) {
  return transaction(async (client) => {
    const result = await client.query(`SELECT durum_kod, gib_ortam, portal_fatura_id, resmi_belge_no, kesen_firma_id,
      gib_gonderen_kullanici_id FROM fatura WHERE id = $1 FOR UPDATE`, [invoice.id]);
    const row = result.rows[0];
    const ettn = String(invoice.gibUuid || '').toLowerCase();
    if (!row || row.gib_ortam !== 'canli' || String(row.portal_fatura_id).toLowerCase() !== ettn
      || String(row.kesen_firma_id) !== invoice.issuerKey) throw httpError(409, 'Faturanın Portal bilgileri değişti. Listeyi yenileyin.');
    if (row.durum_kod === 'resmi_kesildi') return { charged: false, documentNumber: row.resmi_belge_no };
    if (row.durum_kod !== 'gib_taslagi' || !row.gib_gonderen_kullanici_id) throw httpError(409, 'Bu kayda ait canlı gönderim hesabı bulunamadı.');
    const created = await client.query(`INSERT INTO kontor_hareket (kullanici_id, miktar, fatura_id, portal_ettn)
      VALUES ($1, -1, $2, $3) ON CONFLICT DO NOTHING RETURNING id`, [row.gib_gonderen_kullanici_id, invoice.id, ettn]);
    if (!created.rowCount) throw httpError(409, 'Bu Portal belgesi daha önce başka bir kayıtla eşleştirildi.');
    await client.query(`UPDATE fatura SET durum_kod = 'resmi_kesildi', resmi_belge_no = $2,
      gib_islem_sonucu = 'Portal resmi onayı doğrulandı', guncellenme = now() WHERE id = $1`, [invoice.id, documentNumber]);
    return { charged: true, documentNumber };
  });
}

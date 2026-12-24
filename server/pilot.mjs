// Pilot başvurularını, davet bağlantılarını ve davetle kullanıcı hesabı açılmasını yönetir.
import { cleanName, cleanEmail, nameError, emailError, newPasswordError } from '../public/js/account-validation.js';
import { createHash, randomBytes } from 'node:crypto';
import { hashPassword } from './accounts.mjs';
import { query } from './db.mjs';
import { httpError } from './security.mjs';

const PAGE_SIZE = 50;

// Başvuru bilgilerini doğrular ve aynı e-posta ile yinelenen kayıtları oluşturmadan yeni başvuruyu kaydeder.
export async function createPilotApplication(input) {
  const error = nameError(input.name) || nameError(input.firm, true) || emailError(input.email);
  if (error) throw httpError(400, error);
  const name = cleanName(input.name);
  const firm = cleanName(input.firm);
  const email = cleanEmail(input.email);
  await query(`
    INSERT INTO pilot_basvuru (ad_soyad, firma_adi, eposta)
    SELECT $1, $2, $3
    WHERE NOT EXISTS (SELECT 1 FROM kullanici WHERE lower(eposta) = $3 OR lower(kullanici_adi) = $3)
    ON CONFLICT (eposta) DO NOTHING
  `, [name, firm, email]);
}

export async function listPilotApplications(before) {
  if (before && !/^[1-9]\d{0,17}$/.test(before)) throw httpError(400, 'Başvuru sayfası geçersiz.');
  const { rows } = await query(`
    SELECT id, ad_soyad, firma_adi, eposta, olusturulma, davet_bitis,
      CASE
        WHEN hesap_id IS NOT NULL THEN 'activated'
        WHEN davet_bitis > now() THEN 'invited'
        WHEN davet_bitis IS NOT NULL THEN 'expired'
        ELSE 'new'
      END AS durum
    FROM pilot_basvuru
    WHERE ($1::bigint IS NULL OR id < $1)
    ORDER BY id DESC
    LIMIT $2
  `, [before || null, PAGE_SIZE + 1]);
  const page = rows.slice(0, PAGE_SIZE);
  return {
    applications: page.map((row) => ({
      id: String(row.id),
      name: row.ad_soyad,
      firm: row.firma_adi,
      email: row.eposta,
      createdAt: row.olusturulma,
      expiresAt: row.davet_bitis,
      status: row.durum,
    })),
    nextBefore: rows.length > PAGE_SIZE ? String(page.at(-1).id) : null,
  };
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

// Başvuruya bağlı, süreli ve tek kullanımlık bir davet bağlantısı oluşturur.
export async function issuePilotInvite(id) {
  const token = randomBytes(32).toString('base64url');
  const { rows: [application] } = await query(`
    UPDATE pilot_basvuru b
    SET davet_ozeti = $2, davet_bitis = now() + interval '48 hours'
    WHERE b.id = $1 AND b.hesap_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM kullanici WHERE lower(eposta) = b.eposta OR lower(kullanici_adi) = b.eposta)
    RETURNING davet_bitis
  `, [id, tokenHash(token)]);
  if (!application) throw httpError(409, 'Bu başvuru için davet oluşturulamıyor.');
  return { invitePath: `/davet.html#token=${token}`, expiresAt: application.davet_bitis };
}

export async function revokePilotInvite(id) {
  const result = await query(`
    UPDATE pilot_basvuru
    SET davet_ozeti = NULL, davet_bitis = NULL
    WHERE id = $1 AND hesap_id IS NULL AND davet_ozeti IS NOT NULL
  `, [id]);
  if (!result.rowCount) throw httpError(404, 'İptal edilecek davet bulunamadı.');
}

function inviteError() {
  return httpError(400, 'Davet bağlantısı geçersiz, kullanılmış veya süresi dolmuş.');
}

function inviteDigest(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw inviteError();
  return tokenHash(token);
}

export async function inspectPilotInvite(token) {
  const { rows: [application] } = await query(`
    SELECT eposta FROM pilot_basvuru
    WHERE davet_ozeti = $1 AND davet_bitis > now() AND hesap_id IS NULL
  `, [inviteDigest(token)]);
  if (!application) throw inviteError();
  return { email: application.eposta };
}

// Geçerli daveti doğrular, normal kullanıcı hesabını oluşturur ve daveti tüketir.
export async function acceptPilotInvite(token, password) {
  const digest = inviteDigest(token);
  const error = newPasswordError(password);
  if (error) throw httpError(400, error);
  // Hesap açılırken daveti kilitleyerek kabul, iptal ve yenileme işlemlerinin çakışmasını önle.
  const { rowCount } = await query(`
    WITH eligible AS MATERIALIZED (
      SELECT id, eposta, ad_soyad FROM pilot_basvuru
      WHERE davet_ozeti = $1 AND davet_bitis > now() AND hesap_id IS NULL
      FOR UPDATE
    ), created AS (
      INSERT INTO kullanici (eposta, ad_soyad, parola_ozeti, rol_id, baslangic_turu_bekliyor)
      SELECT e.eposta, e.ad_soyad, $2, 'firma_yoneticisi', true
      FROM eligible e
      WHERE NOT EXISTS (SELECT 1 FROM kullanici WHERE lower(eposta) = e.eposta OR lower(kullanici_adi) = e.eposta)
      ON CONFLICT DO NOTHING
      RETURNING id, eposta
    )
    UPDATE pilot_basvuru b
    SET hesap_id = c.id, davet_ozeti = NULL, davet_bitis = NULL
    FROM eligible e JOIN created c ON c.eposta = e.eposta
    WHERE b.id = e.id
  `, [digest, await hashPassword(password)]);
  if (!rowCount) throw inviteError();
}

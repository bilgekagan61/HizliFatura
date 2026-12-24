// Firma ve fatura kayıt işlemlerini, arama, raporlama ve Portal durum güncellemelerini yürütür.
import { query, pool } from "./db.mjs";
import { statisticsDateError, statisticsToday } from "../public/js/statistics-dates.js";
import { chargeGibDraft } from "./credits.mjs";
import { fieldRulesForFirm } from "./fields.mjs";
import { canOperateInvoices } from "./accounts.mjs";
import { firmAccess, invoiceAccess } from "./firm-access.mjs";
import { createNotification } from "./notifications.mjs";
import { seedDefaultFields } from "./schema.mjs";
import { applyInvoiceFields, fieldRulesOf, fieldsFromRows } from "../public/js/fields.js";
import { editRestrictionForCode, fromDatabaseFirm, fromDatabaseInvoice, isInvoiceDate, isInvoiceStatusCode, sourceTypeFromCode, toDatabaseInvoice, validateFirmInput } from "./record-map.mjs";

const invoiceSelect = `
  SELECT
    f.*,
    firma.kisa_ad,
    firma.resmi_unvan,
    firma.vkn AS firma_vkn,
    firma.vergi_dairesi,
    firma.adres AS firma_adres,
    COALESCE(
      json_agg(json_build_object('mesaj', uyari.mesaj, 'alan_adi', uyari.alan_adi))
      FILTER (WHERE uyari.id IS NOT NULL),
      '[]'::json
    ) AS uyarilar
  FROM fatura f
  LEFT JOIN firma ON firma.id = f.kesen_firma_id
  LEFT JOIN fatura_uyari uyari ON uyari.fatura_id = f.id
`;

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function storageError(error) {
  if (error.statusCode) return error;
  if (error.code === "23505") return httpError(409, "Bu kayıt zaten var.");
  if (error.code === "23503") return httpError(409, "Bağlı kayıtlar olduğu için işlem tamamlanamadı.");
  if (error.code === "23514") return httpError(400, "Kayıt veritabanı kurallarına uymuyor.");
  console.error(error);
  return httpError(500, "Kayıt işlemi tamamlanamadı.");
}

async function logAction(client, { userId, firmId = null, action, entityType = null, entityId = null, result, summary }) {
  await client.query(`
    INSERT INTO islem_kaydi (kullanici_id, firma_id, islem, varlik_turu, varlik_id, sonuc, ozet)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
  `, [userId, firmId, action, entityType, entityId, result, summary]);
}

async function withTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw storageError(error);
  } finally {
    client.release();
  }
}

function alanRows(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

// Yalnızca kullanıcının bağlı olduğu firmaları ve alan kurallarını döndürür.
export async function listFirms(user, url) {
  const search = String(url?.searchParams?.get("q") || "").trim();
  const pattern = search ? `%${search}%` : null;
  const result = await query(`
    SELECT
      f.*,
      COALESCE(
        json_agg(json_build_object('alan_kodu', a.alan_kodu, 'goster', a.goster, 'zorunlu', a.zorunlu))
        FILTER (WHERE a.id IS NOT NULL),
        '[]'::json
      ) AS alanlar
    FROM firma f
    LEFT JOIN firma_fatura_alani a ON a.firma_id = f.id
    WHERE ${firmAccess("f.id", "$2")} AND (
      $1::text IS NULL
      OR coalesce(f.kisa_ad, '') ILIKE $1
      OR coalesce(f.resmi_unvan, '') ILIKE $1
      OR coalesce(f.vkn, '') ILIKE $1
      OR coalesce(f.vergi_dairesi, '') ILIKE $1
      OR coalesce(f.adres, '') ILIKE $1
    )
    GROUP BY f.id
    ORDER BY f.kisa_ad, f.id
  `, [pattern, user.id]);
  return result.rows.map((row) => fromDatabaseFirm({ ...row, fields: fieldsFromRows(alanRows(row.alanlar)) }));
}

// Firma kaydını ve firma-kullanıcı bağlantısını aynı işlem içinde oluşturur.
export async function createFirm(user, input) {
  const firm = validateFirmInput(input);
  if (firm.error) throw httpError(400, firm.error);
  return withTransaction(async (client) => {
    const inserted = await client.query(`
      INSERT INTO firma (kisa_ad, resmi_unvan, vkn, vergi_dairesi, adres)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
    `, [firm.name, firm.title, firm.vkn, firm.taxOffice, firm.address]);
    const row = inserted.rows[0];
    await seedDefaultFields(client, row.id);
    await client.query(`
      INSERT INTO firma_kullanici (kullanici_id, firma_id, gonderim_yetkisi)
      VALUES ($1, $2, $3)
    `, [user.id, row.id, canOperateInvoices(user)]);
    await logAction(client, {
      userId: user.id,
      firmId: row.id,
      action: "firma_olustur",
      entityType: "firma",
      entityId: row.id,
      result: "basarili",
      summary: `${row.kisa_ad} firması oluşturuldu.`,
    });
    return fromDatabaseFirm(row);
  });
}

// Kullanıcının yetkili olduğu firma kaydını doğrulanmış bilgilerle günceller.
export async function updateFirm(user, id, input) {
  if (!/^\d+$/.test(String(id))) throw httpError(404, "Firma bulunamadı.");
  const firm = validateFirmInput(input);
  if (firm.error) throw httpError(400, firm.error);
  return withTransaction(async (client) => {
    const updated = await client.query(`
      UPDATE firma
      SET kisa_ad = $2, resmi_unvan = $3, vkn = $4, vergi_dairesi = $5, adres = $6, guncellenme = now()
      WHERE id = $1 AND ${firmAccess("firma.id", "$7")}
      RETURNING *
    `, [id, firm.name, firm.title, firm.vkn, firm.taxOffice, firm.address, user.id]);
    if (!updated.rows[0]) throw httpError(404, "Firma bulunamadı.");
    await logAction(client, {
      userId: user.id,
      firmId: id,
      action: "firma_guncelle",
      entityType: "firma",
      entityId: id,
      result: "basarili",
      summary: `${updated.rows[0].kisa_ad} firması güncellendi.`,
    });
    return fromDatabaseFirm(updated.rows[0]);
  });
}

// Erişim kontrolünden sonra firmanın silinmesini ve bağlı kayıt kurallarını uygular.
export async function deleteFirm(user, id) {
  if (!/^\d+$/.test(String(id))) throw httpError(404, "Firma bulunamadı.");
  return withTransaction(async (client) => {
    const existing = await client.query(`
      SELECT id FROM firma WHERE id = $1 AND ${firmAccess("firma.id", "$2")} FOR UPDATE
    `, [id, user.id]);
    if (!existing.rows[0]) throw httpError(404, "Firma bulunamadı.");
    const linked = await client.query(`
      SELECT
        (SELECT count(*)::int FROM fatura WHERE kesen_firma_id = $1) AS invoices,
        (SELECT count(*)::int FROM aktarim a WHERE a.firma_id = $1 AND EXISTS (SELECT 1 FROM fatura f WHERE f.aktarim_id = a.id)) AS imports
    `, [id]);
    if (linked.rows[0].invoices > 0 || linked.rows[0].imports > 0) {
      throw httpError(409, "Firmaya bağlı faturalar varken firma silinemez.");
    }
    await client.query("DELETE FROM aktarim WHERE firma_id = $1", [id]);
    await client.query("UPDATE islem_kaydi SET firma_id = NULL WHERE firma_id = $1", [id]);
    const removed = await client.query("DELETE FROM firma WHERE id = $1 RETURNING id, kisa_ad", [id]);
    await logAction(client, {
      userId: user.id,
      action: "firma_sil",
      entityType: "firma",
      entityId: id,
      result: "basarili",
      summary: `${removed.rows[0].kisa_ad} firması silindi.`,
    });
    return { ok: true };
  });
}

// Adres üzerindeki firma, tarih, durum ve arama filtrelerini doğrular.
function invoiceFilters(url) {
  const start = url.searchParams.get("baslangic") || null;
  const end = url.searchParams.get("bitis") || null;
  const firmId = url.searchParams.get("firmaId") || null;
  const status = url.searchParams.get("durum") || null;
  if ((start && !isInvoiceDate(start)) || (end && !isInvoiceDate(end))) {
    throw httpError(400, "Geçerli bir tarih girin.");
  }
  if (start && end && start > end) throw httpError(400, "Başlangıç tarihi bitiş tarihinden sonra olamaz.");
  if (firmId && (!/^[1-9]\d{0,18}$/.test(firmId) || BigInt(firmId) > 9223372036854775807n)) {
    throw httpError(400, "Geçerli bir firma seçin.");
  }
  if (status && status !== "tumu" && !isInvoiceStatusCode(status)) throw httpError(400, "Durum tanınmıyor.");
  const search = String(url.searchParams.get("q") || "").trim();
  return { start, end, firmId, status, search: search || null };
}

function invoiceSearchKey(column) {
  return `btrim(regexp_replace(lower(translate(normalize(coalesce(${column}, ''), NFKC),
    'ÇçĞğIİıÖöŞşÜüÂâÎîÛû', 'ccggiiioossuuaaiiuu') COLLATE "C"), '[[:space:]]+', ' ', 'g'))`;
}

export async function listUserActions(userId) {
  const result = await query(`
    SELECT id, olusturulma, islem, sonuc, ozet
    FROM islem_kaydi
    WHERE kullanici_id = $1
    ORDER BY olusturulma DESC, id DESC
    LIMIT 20
  `, [userId]);
  return result.rows.map((row) => ({
    id: String(row.id),
    createdAt: row.olusturulma,
    action: row.islem,
    result: row.sonuc,
    summary: row.ozet,
  }));
}

const STATUS_BREAKDOWN = [
  ["hazir", "Hazır"],
  ["gib_kontrol", "GİB Kontrol"],
  ["gib_test_taslagi", "GİB Test Taslağı"],
  ["gib_taslagi", "GİB Taslağı"],
  ["resmi_kesildi", "Resmi Kesildi"],
  ["kontrol", "Kontrol"],
];
const ISSUED_STATUSES = STATUS_BREAKDOWN.slice(0, 5).map(([code]) => code);
const ALL_STATUSES = STATUS_BREAKDOWN.map(([code]) => code);

function statisticLabel(value, range) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  if (range === "gun") return new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
  if (range === "yil") return String(date.getFullYear());
  return new Intl.DateTimeFormat("tr-TR", { month: "long", year: "numeric" }).format(date);
}

function roundStatisticAmount(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function pointsFromRows(rows, range) {
  const buckets = new Map();
  for (const row of rows) {
    const time = row.dilim instanceof Date ? row.dilim.getTime() : new Date(row.dilim).getTime();
    const key = Number.isNaN(time) ? `raw:${row.dilim}` : String(time);
    const current = buckets.get(key) || {
      label: statisticLabel(row.dilim, range),
      count: 0,
      amount: 0,
      sort: Number.isNaN(time) ? 0 : time,
    };
    current.count += Number(row.adet) || 0;
    current.amount = roundStatisticAmount(current.amount + (Number(row.tutar) || 0));
    buckets.set(key, current);
  }
  return [...buckets.values()]
    .sort((left, right) => left.sort - right.sort)
    .map(({ label, count, amount }) => ({ label, count, amount }));
}

function summarize(points) {
  return {
    totalCount: points.reduce((sum, point) => sum + point.count, 0),
    totalAmount: roundStatisticAmount(points.reduce((sum, point) => sum + point.amount, 0)),
  };
}

function inclusiveDays(start, end) {
  const [startYear, startMonth, startDay] = start.split("-").map(Number);
  const [endYear, endMonth, endDay] = end.split("-").map(Number);
  const span = Date.UTC(endYear, endMonth - 1, endDay) - Date.UTC(startYear, startMonth - 1, startDay);
  return Math.round(span / 86400000) + 1;
}

function bucketForSpan(start, end) {
  const days = inclusiveDays(start, end);
  if (days <= 62) return "gun";
  if (days <= 730) return "ay";
  return "yil";
}

function resolveStatisticRange(url) {
  const today = statisticsToday();
  const end = url.searchParams.get("bitis") || today;
  const start = url.searchParams.get("baslangic") || `${end.slice(0, 8)}01`;
  const error = statisticsDateError(start, end, today);
  if (error) throw httpError(400, error);
  return { start, end, bucket: bucketForSpan(start, end) };
}

const FIRM_STATUSES = ["kontrol", "hazir", "gib_taslagi", "resmi_kesildi"];

async function invoiceStatisticsByFirm(user, { start, end }, firmId) {
  const { rows } = await query(`
    SELECT f.kesen_firma_id AS firma_id, COALESCE(firma.kisa_ad, 'Firması seçilmemiş') AS firma_adi,
           CASE WHEN f.durum_kod = 'gib_kontrol' THEN 'kontrol' ELSE f.durum_kod END AS durum,
           count(*)::int AS adet,
           COALESCE(sum(COALESCE(f.odenecek_toplam, f.tutar)), 0)::float8 AS tutar
    FROM fatura f LEFT JOIN firma ON firma.id = f.kesen_firma_id
    WHERE ${invoiceAccess("$5")}
      AND f.fatura_tarihi BETWEEN $1::date AND $2::date
      AND ($3::bigint IS NULL OR f.kesen_firma_id = $3)
      AND f.durum_kod = ANY($4::text[])
    GROUP BY f.kesen_firma_id, firma.kisa_ad, durum
    ORDER BY f.kesen_firma_id IS NULL, firma.kisa_ad, f.kesen_firma_id
  `, [start, end, firmId, [...FIRM_STATUSES, "gib_kontrol"], user.id]);

  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.firma_id)) groups.set(row.firma_id, { id: row.firma_id, name: row.firma_adi, statuses: [] });
    groups.get(row.firma_id).statuses.push({ code: row.durum, count: row.adet, amount: row.tutar });
  }
  const firms = [...groups.values()].map((firm) => ({ ...firm, ...summarize(firm.statuses) }));
  return {
    start,
    end,
    firms,
    ...summarize(firms.flatMap((firm) => firm.statuses)),
  };
}

// Yetkili faturaları seçili tarih aralığına göre gruplar ve istatistik sonucunu hazırlar.
export async function invoiceStatistics(user, url) {
  const range = resolveStatisticRange(url);
  const { firmId, status } = invoiceFilters(url);
  if (url.searchParams.get("gorunum") === "firma") return invoiceStatisticsByFirm(user, range, firmId);

  const trunc = { gun: "day", ay: "month", yil: "year" }[range.bucket];
  const statuses = status === "tumu" ? ALL_STATUSES : status ? [status] : ISSUED_STATUSES;
  const result = await query(`
    SELECT durum_kod,
           date_trunc($1, fatura_tarihi::timestamp) AS dilim,
           count(*)::int AS adet,
           coalesce(sum(coalesce(odenecek_toplam, tutar)), 0)::float8 AS tutar
    FROM fatura f
    WHERE ${invoiceAccess("$6")}
      AND ($2::bigint IS NULL OR kesen_firma_id = $2)
      AND fatura_tarihi >= $3::date
      AND fatura_tarihi <= $4::date
      AND durum_kod = ANY($5::text[])
    GROUP BY durum_kod, dilim
    ORDER BY dilim
  `, [trunc, firmId, range.start, range.end, statuses, user.id]);
  const points = pointsFromRows(result.rows, range.bucket);
  const summary = summarize(points);
  const payload = {
    start: range.start,
    end: range.end,
    bucket: range.bucket,
    firmId: firmId || "",
    status: status || "",
    totalCount: summary.totalCount,
    totalAmount: summary.totalAmount,
    points,
  };
  if (status === "tumu") {
    payload.groups = STATUS_BREAKDOWN.map(([code, label]) => {
      const groupPoints = pointsFromRows(result.rows.filter((row) => row.durum_kod === code), range.bucket);
      const groupSummary = summarize(groupPoints);
      return {
        status: code,
        label,
        totalCount: groupSummary.totalCount,
        totalAmount: groupSummary.totalAmount,
        points: groupPoints,
      };
    });
  }
  return payload;
}

// Yetkiye ve filtrelere uygun faturaları veritabanından getirir.
export async function listInvoices(user, url) {
  const filters = invoiceFilters(url);
  const status = filters.status === "tumu" ? null : filters.status;
  const result = await query(`
    ${invoiceSelect}
    WHERE ${invoiceAccess("$5")}
      AND ($1::date IS NULL OR f.fatura_tarihi >= $1)
      AND ($2::date IS NULL OR f.fatura_tarihi <= $2)
      AND ($3::bigint IS NULL OR f.kesen_firma_id = $3)
      AND ($6::text IS NULL OR f.durum_kod = $6)
      AND (
        $4::text IS NULL
        OR EXISTS (
          SELECT 1 FROM unnest(ARRAY[
            f.alici_ad_soyad, f.alici_unvan, f.plaka, f.telefon, f.tc_vkn, f.id::text, f.resmi_belge_no,
            concat('YRL', to_char(f.fatura_tarihi, 'YYYY'), lpad(f.id::text, greatest(9, length(f.id::text)), '0'))
          ]) AS searchable(value)
          WHERE strpos(${invoiceSearchKey('searchable.value')}, ${invoiceSearchKey('$4::text')}) > 0
        )
      )
    GROUP BY f.id, firma.id
    ORDER BY f.fatura_tarihi DESC, f.id DESC
  `, [filters.start, filters.end, filters.firmId, filters.search, user.id, status]);
  return result.rows.map(fromDatabaseInvoice);
}

export async function invoiceStatusCounts(user, date) {
  if (date && !isInvoiceDate(date)) throw httpError(400, "Geçerli bir tarih girin.");
  const day = date || null;
  const { rows: [counts] } = await query(`
    SELECT count(*) FILTER (WHERE f.fatura_tarihi = $1::date)::integer AS today,
      count(*) FILTER (WHERE f.durum_kod = 'hazir')::integer AS ready,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM fatura_uyari u WHERE u.fatura_id = f.id))::integer AS warning
    FROM fatura f
    WHERE ${invoiceAccess("$2")}
  `, [day, user.id]);
  return counts;
}

export async function listBulkCheckInvoices(user) {
  const { rows } = await query(`
    SELECT id, kesen_firma_id, fatura_tarihi, alici_turu, alici_ad_soyad, alici_unvan,
      tc_vkn, plaka, tutar, odenecek_toplam, portal_detay->'totals' AS portal_totals, kaynak
    FROM fatura f
    WHERE ${invoiceAccess("$1")}
  `, [user.id]);
  return rows.map((row) => {
    const { issuerKey, issueDate, customerType, title, firstName, lastName, taxId, plate, total, localNo, sourceType }
      = fromDatabaseInvoice({ ...row, portal_detay: { totals: row.portal_totals } });
    return { issuerKey, issueDate, customerType, title, firstName, lastName, taxId, plate, total, localNo, sourceType };
  });
}

async function insertWarnings(client, invoiceId, warnings) {
  for (const warning of warnings) {
    await client.query(`
      INSERT INTO fatura_uyari (fatura_id, alan_adi, uyari_turu, mesaj)
      VALUES ($1, $2, $3, $4)
    `, [invoiceId, warning.alan_adi, warning.uyari_turu, warning.mesaj]);
  }
}

async function insertInvoices(client, userId, records) {
  // Her faturanın kendi aktarım kaydı olması için kimlikleri ek sorgu gerektirmeden önceden ayır.
  const { rows } = await client.query(`
    WITH batch AS MATERIALIZED (
      SELECT payload.ordinality,
        CASE WHEN invoice.kaynak <> 'manuel' THEN nextval(pg_get_serial_sequence('aktarim', 'id')) END AS import_id,
        payload.value->'warnings' AS warnings, invoice.*
      FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS payload
      CROSS JOIN LATERAL jsonb_populate_record(NULL::fatura, payload.value) AS invoice
    ), imports AS (
      INSERT INTO aktarim (id, kullanici_id, firma_id, kaynak, filtre_tarihi, okuma_izni, cozumlenen_satir_sayisi, uyari_sayisi)
      OVERRIDING SYSTEM VALUE
      SELECT import_id, $1, kesen_firma_id, kaynak, fatura_tarihi, NULL, 1, jsonb_array_length(warnings)
      FROM batch WHERE import_id IS NOT NULL
      RETURNING id
    ), inserted AS (
      INSERT INTO fatura (
        aktarim_id, kaynak, kesen_firma_id, olusturan_kullanici_id, durum_kod, fatura_tarihi, belge_turu,
        alici_turu, alici_ad_soyad, alici_unvan, tc_vkn, adres, sehir, ilce, plaka, telefon, satis_kanali,
        hizmet, tutar, matrah, kdv_tutari, odenecek_toplam, mukerrer_anahtari, istek_anahtari, portal_detay, fatura_notu
      )
      SELECT imports.id, b.kaynak, b.kesen_firma_id, $1, b.durum_kod, b.fatura_tarihi, b.belge_turu,
        b.alici_turu, b.alici_ad_soyad, b.alici_unvan, b.tc_vkn, b.adres, b.sehir, b.ilce, b.plaka, b.telefon, b.satis_kanali,
        b.hizmet, b.tutar, b.matrah, b.kdv_tutari, b.odenecek_toplam, b.mukerrer_anahtari, b.istek_anahtari, b.portal_detay, b.fatura_notu
      FROM batch b LEFT JOIN imports ON imports.id = b.import_id
      ORDER BY b.ordinality
      RETURNING id, istek_anahtari
    ), saved_warnings AS (
      INSERT INTO fatura_uyari (fatura_id, alan_adi, uyari_turu, mesaj)
      SELECT i.id, w.alan_adi, w.uyari_turu, w.mesaj
      FROM inserted i JOIN batch b USING (istek_anahtari)
      CROSS JOIN LATERAL jsonb_to_recordset(b.warnings) AS w(alan_adi text, uyari_turu text, mesaj text)
    )
    SELECT i.id FROM inserted i JOIN batch b USING (istek_anahtari) ORDER BY b.ordinality
  `, [userId, JSON.stringify(records)]);
  return rows.map((row) => String(row.id));
}

function invoiceFirmId(invoice) {
  const id = String(invoice?.issuerKey ?? "").trim();
  if (!id) return null;
  if (!/^\d{1,19}$/.test(id) || BigInt(id) < 1n || BigInt(id) > 9223372036854775807n) {
    throw httpError(404, "Faturayı kesen firma bulunamadı.");
  }
  return String(BigInt(id));
}

// En fazla 100 taslağı firma kuralları ve uyarılarıyla tek işlem içinde kaydeder.
export async function createInvoices(user, invoices) {
  if (!Array.isArray(invoices) || !invoices.length) throw httpError(400, "Kaydedilecek fatura yok.");
  if (invoices.length > 100) throw httpError(400, "Tek seferde en fazla 100 fatura kaydedilebilir.");
  return withTransaction(async (client) => {
    const firmIds = invoices.map(invoiceFirmId);
    const selectedFirmIds = [...new Set(firmIds.filter(Boolean))];
    const firmRules = new Map();
    if (selectedFirmIds.length) {
      const { rows } = await client.query(`
        SELECT f.id, COALESCE(json_agg(json_build_object('alan_kodu', a.alan_kodu, 'goster', a.goster, 'zorunlu', a.zorunlu))
          FILTER (WHERE a.id IS NOT NULL), '[]'::json) AS alanlar
        FROM firma f LEFT JOIN firma_fatura_alani a ON a.firma_id = f.id
        WHERE f.id = ANY($1::bigint[]) AND ${firmAccess("f.id", "$2")} GROUP BY f.id
      `, [selectedFirmIds, user.id]);
      if (rows.length !== selectedFirmIds.length) throw httpError(404, "Faturayı kesen firma bulunamadı.");
      for (const row of rows) firmRules.set(String(row.id), fieldRulesOf({ fields: fieldsFromRows(alanRows(row.alanlar)) }));
    }
    const records = invoices.map((invoice, index) => {
      const firmId = firmIds[index];
      const { kaynak, fields, warnings } = toDatabaseInvoice(applyInvoiceFields(invoice, firmRules.get(firmId)), firmId);
      return { ...fields, kaynak, warnings, portal_detay: fields.portal_detay ? JSON.parse(fields.portal_detay) : null };
    });
    const ids = await insertInvoices(client, user.id, records);
    const loaded = await getInvoicesByIds(user, ids, client);
    const byId = new Map(loaded.map((invoice) => [invoice.id, invoice]));
    const saved = ids.map((id) => byId.get(id));
    await logAction(client, {
      userId: user.id,
      action: "fatura_olustur",
      entityType: "fatura",
      result: "basarili",
      summary: `${saved.length} fatura kaydı oluşturuldu.`,
    });
    const reviewCount = saved.filter((invoice) => invoice.status === "Kontrol").length;
    const readyCount = saved.length - reviewCount;
    const title = reviewCount
      ? saved.length === 1 ? "Fatura kontrol bekliyor" : `${saved.length} fatura kaydedildi`
      : saved.length === 1 ? "Fatura taslağı kaydedildi" : `${saved.length} fatura kaydedildi`;
    const message = reviewCount
      ? `${reviewCount} fatura kontrol bekliyor.${readyCount ? ` ${readyCount} fatura hazır olarak kaydedildi.` : ""}`
      : saved.length === 1 ? "Fatura taslağı hazır durumda kaydedildi." : `${saved.length} fatura taslağı hazır durumda kaydedildi.`;
    await createNotification({
      userId: user.id,
      tur: reviewCount ? "uyari" : "basari",
      baslik: title,
      mesaj: message,
      baglanti: "archive.html",
    }, client);
    return saved;
  });
}

function requireEditableInvoice(row) {
  if (!row) throw httpError(404, "Fatura bulunamadı.");
  if (row.durum_kod === "resmi_kesildi" || (row.gib_ortam === "canli" && ["gib_taslagi", "gib_kontrol"].includes(row.durum_kod))) {
    throw httpError(409, "Canlı Portal kaydı uygulamadan düzenlenemez veya silinemez.");
  }
}

// Fatura durumunu, firma erişimini ve düzenleme kurallarını kontrol ederek kaydı günceller.
export async function updateInvoice(user, id, invoice) {
  if (!/^\d+$/.test(String(id))) throw httpError(404, "Fatura bulunamadı.");
  return withTransaction(async (client) => {
    const { rows: [saved] } = await client.query(`
      SELECT durum_kod, gib_ortam, istek_anahtari, kaynak, portal_detay, kesen_firma_id, olusturan_kullanici_id
      FROM fatura f WHERE f.id = $1 AND ${invoiceAccess("$2")} FOR UPDATE
    `, [id, user.id]);
    requireEditableInvoice(saved);
    const restriction = editRestrictionForCode(saved.durum_kod);
    if (restriction) throw httpError(409, restriction);
    if (saved.portal_detay && !invoice.portalDetails) throw httpError(400, 'Fatura satırlarını ve belge ayrıntılarını yeniden yükleyin.');
    const firmId = invoiceFirmId(invoice);
    if (firmId && firmId !== saved.kesen_firma_id && !await getFirm(user, firmId, client)) {
      throw httpError(404, "Faturayı kesen firma bulunamadı.");
    }
    if (!firmId && String(saved.olusturan_kullanici_id) !== String(user.id)) {
      throw httpError(409, "Bu fatura firmasız taslağa dönüştürülemez.");
    }
    const rules = await fieldRulesForFirm(firmId, client.query.bind(client));
    const edited = { ...invoice, uuid: saved.istek_anahtari, sourceType: sourceTypeFromCode(saved.kaynak) };
    const mapped = toDatabaseInvoice(applyInvoiceFields(edited, rules), firmId);
    await client.query(`
      UPDATE fatura SET
        kesen_firma_id = $2,
        durum_kod = $3,
        fatura_tarihi = $4,
        belge_turu = $5,
        alici_turu = $6,
        alici_ad_soyad = $7,
        alici_unvan = $8,
        tc_vkn = $9,
        adres = $10,
        sehir = $11,
        ilce = $12,
        plaka = $13,
        telefon = $14,
        hizmet = $15,
        satis_kanali = $16,
        tutar = $17,
        matrah = $18,
        kdv_tutari = $19,
        odenecek_toplam = $20,
        portal_detay = $21::jsonb,
        fatura_notu = $22,
        gib_ortam = NULL,
        portal_fatura_id = NULL,
        gib_islem_sonucu = NULL,
        gib_gonderim_zamani = NULL,
        gib_gonderen_kullanici_id = NULL,
        guncellenme = now()
      WHERE id = $1
    `, [
      id,
      mapped.fields.kesen_firma_id,
      mapped.fields.durum_kod,
      mapped.fields.fatura_tarihi,
      mapped.fields.belge_turu,
      mapped.fields.alici_turu,
      mapped.fields.alici_ad_soyad,
      mapped.fields.alici_unvan,
      mapped.fields.tc_vkn,
      mapped.fields.adres,
      mapped.fields.sehir,
      mapped.fields.ilce,
      mapped.fields.plaka,
      mapped.fields.telefon,
      mapped.fields.hizmet,
      mapped.fields.satis_kanali,
      mapped.fields.tutar,
      mapped.fields.matrah,
      mapped.fields.kdv_tutari,
      mapped.fields.odenecek_toplam,
      mapped.fields.portal_detay,
      mapped.fields.fatura_notu,
    ]);
    await client.query("DELETE FROM fatura_uyari WHERE fatura_id = $1", [id]);
    await insertWarnings(client, id, mapped.warnings);
    await logAction(client, {
      userId: user.id,
      firmId,
      action: "fatura_guncelle",
      entityType: "fatura",
      entityId: id,
      result: "basarili",
      summary: `Fatura ${id} güncellendi.`,
    });
    const [updated] = await getInvoicesByIds(user, [id], client);
    return updated;
  });
}

// Fatura erişimini ve silme kısıtlarını doğruladıktan sonra kaydı siler.
export async function deleteInvoice(user, id) {
  if (!/^\d+$/.test(String(id))) throw httpError(404, "Fatura bulunamadı.");
  return withTransaction(async (client) => {
    const current = await client.query(`
      SELECT durum_kod, gib_ortam, aktarim_id
      FROM fatura f WHERE f.id = $1 AND ${invoiceAccess("$2")} FOR UPDATE
    `, [id, user.id]);
    requireEditableInvoice(current.rows[0]);
    await client.query("DELETE FROM fatura WHERE id = $1", [id]);
    if (current.rows[0].aktarim_id) {
      await client.query("DELETE FROM aktarim WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM fatura WHERE aktarim_id = $1)", [current.rows[0].aktarim_id]);
    }
    await logAction(client, {
      userId: user.id,
      action: "fatura_sil",
      entityType: "fatura",
      entityId: id,
      result: "basarili",
      summary: `Fatura ${id} silindi.`,
    });
    return { ok: true };
  });
}

export async function getFirm(user, id, runner = pool) {
  if (!/^\d+$/.test(String(id))) return null;
  const result = await runner.query(`
    SELECT * FROM firma WHERE id = $1 AND ${firmAccess("firma.id", "$2")}
  `, [id, user.id]);
  return result.rows[0] ? fromDatabaseFirm(result.rows[0]) : null;
}

export async function getInvoicesByIds(user, ids, runner = pool) {
  const numericIds = [...new Set(ids.map(String))].filter((id) => /^\d+$/.test(id));
  if (!numericIds.length) return [];
  const result = await runner.query(`
    ${invoiceSelect}
    WHERE f.id = ANY($1::bigint[]) AND ${invoiceAccess("$2")}
    GROUP BY f.id, firma.id
  `, [numericIds, user.id]);
  return result.rows.map(fromDatabaseInvoice);
}

// Portal işlem sonucunu kayda işler ve gerekiyorsa canlı taslak kontörünü düşer.
export async function markInvoiceGib(user, id, firmId, patch) {
  const environment = patch.environment === "PROD" ? "canli" : "test";
  const portalId = patch.portalId ? String(patch.portalId).trim() : null;
  const message = patch.message ? String(patch.message).trim() : null;
  if (patch.code === "gib_test_taslagi" && environment !== "test") {
    throw httpError(400, "Test taslağı yalnız test ortamında kaydedilir.");
  }
  const liveDraft = patch.code === "gib_taslagi";
  if (liveDraft && (environment !== "canli" || !patch.ok || !portalId)) {
    throw httpError(400, "Canlı taslak için doğrulanmış Portal kaydı gerekli.");
  }
  return withTransaction(async (client) => {
    if (liveDraft) await chargeGibDraft(client, user.id, id, portalId, patch.creditReservation);
    const updated = await client.query(`
      UPDATE fatura SET
        durum_kod = $2,
        gib_ortam = $3,
        portal_fatura_id = $4,
        gib_islem_sonucu = $5,
        gib_gonderim_zamani = now(),
        gib_gonderen_kullanici_id = $6,
        guncellenme = now()
      WHERE id = $1 AND kesen_firma_id = $7 AND durum_kod = 'hazir'
        AND ${firmAccess("fatura.kesen_firma_id", "$6")}
    `, [id, patch.code, environment, portalId, message, user.id, firmId]);
    if (!updated.rowCount) throw httpError(409, "Fatura artık Hazır durumunda değil. Listeyi yenileyin.");
    await client.query(`
      INSERT INTO islem_kaydi (kullanici_id, firma_id, islem, varlik_turu, varlik_id, sonuc, ozet)
      SELECT $1, kesen_firma_id, 'gib_taslak', 'fatura', $2, $3, $4
      FROM fatura
      WHERE id = $2
    `, [user.id, id, patch.ok ? "basarili" : "hata", message || "GİB taslak sonucu kaydedildi."]);
    return { charged: liveDraft };
  });
}

// Portal onayı doğrulanmış belge numarasını ve resmî fatura durumunu kaydeder.
export async function recordOfficialInvoice(invoice, documentNumber) {
  return withTransaction(async (client) => {
    const { rows: [row] } = await client.query(`SELECT durum_kod, gib_ortam, portal_fatura_id, resmi_belge_no,
      kesen_firma_id FROM fatura WHERE id = $1 FOR UPDATE`, [invoice.id]);
    const ettn = String(invoice.gibUuid || '').toLowerCase();
    if (!row || !ettn || row.gib_ortam !== 'canli' || String(row.portal_fatura_id).toLowerCase() !== ettn
      || String(row.kesen_firma_id) !== invoice.issuerKey) throw httpError(409, 'Faturanın Portal bilgileri değişti. Listeyi yenileyin.');
    if (row.durum_kod === 'resmi_kesildi') return { charged: false, documentNumber: row.resmi_belge_no };
    if (row.durum_kod !== 'gib_taslagi') throw httpError(409, 'Bu kayıt canlı Portal taslağı değil.');
    await client.query(`UPDATE fatura SET durum_kod = 'resmi_kesildi', resmi_belge_no = $2,
      gib_islem_sonucu = 'Portal resmi onayı doğrulandı', guncellenme = now() WHERE id = $1`, [invoice.id, documentNumber]);
    return { charged: false, documentNumber };
  });
}

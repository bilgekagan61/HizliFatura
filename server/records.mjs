import { query, pool } from "./db.mjs";
import { fieldRulesForFirm } from "./fields.mjs";
import { createNotification } from "./notifications.mjs";
import { seedDefaultFields } from "./schema.mjs";
import { applyInvoiceFields, fieldsFromRows } from "../public/js/fields.js";
import { fromDatabaseFirm, fromDatabaseInvoice, sourceTypeFromCode, toDatabaseInvoice, validateFirmInput } from "./record-map.mjs";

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

export async function listFirms(url) {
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
    WHERE $1::text IS NULL
      OR coalesce(f.kisa_ad, '') ILIKE $1
      OR coalesce(f.resmi_unvan, '') ILIKE $1
      OR coalesce(f.vkn, '') ILIKE $1
      OR coalesce(f.vergi_dairesi, '') ILIKE $1
      OR coalesce(f.adres, '') ILIKE $1
    GROUP BY f.id
    ORDER BY f.kisa_ad, f.id
  `, [pattern]);
  return result.rows.map((row) => fromDatabaseFirm({ ...row, fields: fieldsFromRows(alanRows(row.alanlar)) }));
}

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
    `, [user.id, row.id, user.roleCode !== "goruntuleme"]);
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

export async function updateFirm(user, id, input) {
  if (!/^\d+$/.test(String(id))) throw httpError(404, "Firma bulunamadı.");
  const firm = validateFirmInput(input);
  if (firm.error) throw httpError(400, firm.error);
  return withTransaction(async (client) => {
    const updated = await client.query(`
      UPDATE firma
      SET kisa_ad = $2, resmi_unvan = $3, vkn = $4, vergi_dairesi = $5, adres = $6, guncellenme = now()
      WHERE id = $1
      RETURNING *
    `, [id, firm.name, firm.title, firm.vkn, firm.taxOffice, firm.address]);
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

export async function deleteFirm(user, id) {
  if (!/^\d+$/.test(String(id))) throw httpError(404, "Firma bulunamadı.");
  return withTransaction(async (client) => {
    const existing = await client.query("SELECT id, kisa_ad FROM firma WHERE id = $1", [id]);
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

function invoiceFilters(url) {
  const start = url.searchParams.get("baslangic");
  const end = url.searchParams.get("bitis");
  const firmId = url.searchParams.get("firmaId");
  const search = String(url.searchParams.get("q") || "").trim();
  return {
    start: /^\d{4}-\d{2}-\d{2}$/.test(start || "") ? start : null,
    end: /^\d{4}-\d{2}-\d{2}$/.test(end || "") ? end : null,
    firmId: /^\d+$/.test(firmId || "") ? firmId : null,
    search: search || null,
  };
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

function readIsoDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value : "";
}

function todayIso(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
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
  let start = readIsoDate(url.searchParams.get("baslangic"));
  let end = readIsoDate(url.searchParams.get("bitis"));
  const today = todayIso();
  if (!start && !end) {
    start = `${today.slice(0, 8)}01`;
    end = today;
  } else {
    if (!start) start = `${end.slice(0, 8)}01`;
    if (!end) end = today;
    if (start > end) [start, end] = [end, start];
  }
  return { start, end, bucket: bucketForSpan(start, end) };
}

export async function invoiceStatistics(url) {
  const range = resolveStatisticRange(url);
  const trunc = { gun: "day", ay: "month", yil: "year" }[range.bucket];
  const status = String(url.searchParams.get("durum") || "");
  if (status && status !== "tumu" && !ALL_STATUSES.includes(status)) throw httpError(400, "Durum tanınmıyor.");
  const firmParam = url.searchParams.get("firmaId");
  const firmId = /^\d+$/.test(firmParam || "") ? firmParam : null;
  const statuses = status === "tumu" ? ALL_STATUSES : status ? [status] : ISSUED_STATUSES;
  const result = await query(`
    SELECT durum_kod,
           date_trunc($1, fatura_tarihi::timestamp) AS dilim,
           count(*)::int AS adet,
           coalesce(sum(coalesce(odenecek_toplam, tutar)), 0)::float8 AS tutar
    FROM fatura
    WHERE ($2::bigint IS NULL OR kesen_firma_id = $2)
      AND fatura_tarihi >= $3::date
      AND fatura_tarihi <= $4::date
      AND durum_kod = ANY($5::text[])
    GROUP BY durum_kod, dilim
    ORDER BY dilim
  `, [trunc, firmId, range.start, range.end, statuses]);
  const points = pointsFromRows(result.rows, range.bucket);
  const summary = summarize(points);
  const payload = {
    start: range.start,
    end: range.end,
    bucket: range.bucket,
    firmId: firmId || "",
    status,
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

export async function listInvoices(url) {
  const filters = invoiceFilters(url);
  const result = await query(`
    ${invoiceSelect}
    WHERE ($1::date IS NULL OR f.fatura_tarihi >= $1)
      AND ($2::date IS NULL OR f.fatura_tarihi <= $2)
      AND ($3::bigint IS NULL OR f.kesen_firma_id = $3)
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
  `, [filters.start, filters.end, filters.firmId, filters.search]);
  return result.rows.map(fromDatabaseInvoice);
}

async function insertWarnings(client, invoiceId, warnings) {
  for (const warning of warnings) {
    await client.query(`
      INSERT INTO fatura_uyari (fatura_id, alan_adi, uyari_turu, mesaj)
      VALUES ($1, $2, $3, $4)
    `, [invoiceId, warning.alan_adi, warning.uyari_turu, warning.mesaj]);
  }
}

async function insertImport(client, user, firmId, kaynak, issueDate) {
  const inserted = await client.query(`
    INSERT INTO aktarim (kullanici_id, firma_id, kaynak, filtre_tarihi, okuma_izni, cozumlenen_satir_sayisi, uyari_sayisi)
    VALUES ($1, $2, $3, $4, NULL, 0, 0)
    RETURNING id
  `, [user.id, firmId, kaynak, issueDate]);
  return inserted.rows[0].id;
}

async function insertInvoice(client, user, invoice, firmId) {
  const rules = await fieldRulesForFirm(firmId, (text, params) => client.query(text, params));
  const mapped = toDatabaseInvoice(applyInvoiceFields(invoice, rules), firmId);
  let importId = null;
  if (mapped.kaynak !== "manuel") {
    importId = await insertImport(client, user, firmId, mapped.kaynak, mapped.fields.fatura_tarihi);
  }
  const inserted = await client.query(`
    INSERT INTO fatura (
      aktarim_id, kaynak, kesen_firma_id, olusturan_kullanici_id, durum_kod, fatura_tarihi, belge_turu,
      alici_turu, alici_ad_soyad, alici_unvan, tc_vkn, adres, sehir, ilce, plaka, telefon, satis_kanali,
      hizmet, tutar, matrah, kdv_tutari, odenecek_toplam, mukerrer_anahtari, istek_anahtari, portal_detay, fatura_notu
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7,
      $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
      $18, $19, $20, $21, $22, $23, $24, $25::jsonb, $26
    )
    RETURNING id
  `, [
    importId,
    mapped.kaynak,
    mapped.fields.kesen_firma_id,
    user.id,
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
    mapped.fields.satis_kanali,
    mapped.fields.hizmet,
    mapped.fields.tutar,
    mapped.fields.matrah,
    mapped.fields.kdv_tutari,
    mapped.fields.odenecek_toplam,
    mapped.fields.mukerrer_anahtari,
    mapped.fields.istek_anahtari,
    mapped.fields.portal_detay,
    mapped.fields.fatura_notu,
  ]);
  await insertWarnings(client, inserted.rows[0].id, mapped.warnings);
  if (importId) {
    await client.query(`
      UPDATE aktarim
      SET cozumlenen_satir_sayisi = 1, uyari_sayisi = $2, guncellenme = now()
      WHERE id = $1
    `, [importId, mapped.warnings.length]);
  }
  return inserted.rows[0].id;
}

async function readInvoice(client, id) {
  const result = await client.query(`
    ${invoiceSelect}
    WHERE f.id = $1
    GROUP BY f.id, firma.id
  `, [id]);
  return result.rows[0] ? fromDatabaseInvoice(result.rows[0]) : null;
}

export async function createInvoices(user, invoices) {
  if (!Array.isArray(invoices) || !invoices.length) throw httpError(400, "Kaydedilecek fatura yok.");
  if (invoices.length > 100) throw httpError(400, "Tek seferde en fazla 100 fatura kaydedilebilir.");
  return withTransaction(async (client) => {
    const saved = [];
    for (const invoice of invoices) {
      const firmId = /^\d+$/.test(String(invoice.issuerKey || "")) ? String(invoice.issuerKey) : null;
      if (firmId) {
        const firm = await client.query("SELECT id FROM firma WHERE id = $1", [firmId]);
        if (!firm.rows[0]) throw httpError(400, "Faturayı kesen firma bulunamadı.");
      }
      const id = await insertInvoice(client, user, invoice, firmId);
      saved.push(await readInvoice(client, id));
    }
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

export async function updateInvoice(user, id, invoice) {
  if (!/^\d+$/.test(String(id))) throw httpError(404, "Fatura bulunamadı.");
  return withTransaction(async (client) => {
    const current = await client.query("SELECT id, durum_kod, gib_ortam, istek_anahtari, kaynak, aktarim_id, portal_detay FROM fatura WHERE id = $1 FOR UPDATE", [id]);
    requireEditableInvoice(current.rows[0]);
    if (current.rows[0].portal_detay && !invoice.portalDetails) throw httpError(400, 'Fatura satırlarını ve belge ayrıntılarını yeniden yükleyin.');
    const firmId = /^\d+$/.test(String(invoice.issuerKey || "")) ? String(invoice.issuerKey) : null;
    const rules = await fieldRulesForFirm(firmId, (text, params) => client.query(text, params));
    const saved = current.rows[0];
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
    return readInvoice(client, id);
  });
}

export async function deleteInvoice(user, id) {
  if (!/^\d+$/.test(String(id))) throw httpError(404, "Fatura bulunamadı.");
  return withTransaction(async (client) => {
    const current = await client.query("SELECT durum_kod, gib_ortam, aktarim_id FROM fatura WHERE id = $1 FOR UPDATE", [id]);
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

export async function getFirm(id) {
  if (!/^\d+$/.test(String(id))) return null;
  const result = await query("SELECT * FROM firma WHERE id = $1", [id]);
  return result.rows[0] ? fromDatabaseFirm(result.rows[0]) : null;
}

export async function getInvoicesByIds(ids) {
  const numericIds = [...new Set(ids.map(String))].filter((id) => /^\d+$/.test(id));
  if (!numericIds.length) return [];
  const result = await query(`
    ${invoiceSelect}
    WHERE f.id = ANY($1::bigint[])
    GROUP BY f.id, firma.id
  `, [numericIds]);
  return result.rows.map(fromDatabaseInvoice);
}

export async function markInvoiceGib(user, id, patch) {
  const environment = patch.environment === "PROD" ? "canli" : "test";
  const portalId = patch.portalId ? String(patch.portalId).trim() : null;
  const message = patch.message ? String(patch.message).trim() : null;
  if (patch.code === "gib_test_taslagi" && environment !== "test") {
    throw httpError(400, "Test taslağı yalnız test ortamında kaydedilir.");
  }
  if (patch.code === "gib_taslagi" && environment !== "canli") {
    throw httpError(400, "Canlı taslak yalnız canlı ortamda kaydedilir.");
  }
  await withTransaction(async (client) => {
    const updated = await client.query(`
      UPDATE fatura SET
        durum_kod = $2,
        gib_ortam = $3,
        portal_fatura_id = $4,
        gib_islem_sonucu = $5,
        gib_gonderim_zamani = now(),
        gib_gonderen_kullanici_id = $6,
        guncellenme = now()
      WHERE id = $1 AND durum_kod <> 'resmi_kesildi'
    `, [id, patch.code, environment, portalId, message, user.id]);
    if (!updated.rowCount) throw httpError(404, "Fatura bulunamadı.");
    await client.query(`
      INSERT INTO islem_kaydi (kullanici_id, firma_id, islem, varlik_turu, varlik_id, sonuc, ozet)
      SELECT $1, kesen_firma_id, 'gib_taslak', 'fatura', $2, $3, $4
      FROM fatura
      WHERE id = $2
    `, [user.id, id, patch.ok ? "basarili" : "hata", message || "GİB taslak sonucu kaydedildi."]);
  });
}

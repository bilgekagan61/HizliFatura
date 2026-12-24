// Firmalara özel fatura alanlarının gösterilme ve zorunluluk kurallarını saklar.
import { query } from "./db.mjs";
import { canOperateInvoices } from "./accounts.mjs";
import { firmAccess } from "./firm-access.mjs";
import { fieldRulesOf, fieldsFromRows, normalizeFieldInput } from "../public/js/fields.js";
import { seedDefaultFields } from "./schema.mjs";

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export async function fieldRulesForFirm(firmId, runner = query) {
  if (!/^\d+$/.test(String(firmId || ""))) return fieldRulesOf(null);
  const result = await runner(
    "SELECT alan_kodu, goster, zorunlu FROM firma_fatura_alani WHERE firma_id = $1",
    [firmId],
  );
  if (!result.rows.length) return fieldRulesOf(null);
  return fieldRulesOf({ fields: fieldsFromRows(result.rows) });
}

// Firma yetkisi ve alan kuralları doğrulandıktan sonra ayarları kaydeder.
export async function saveFirmFields(user, firmId, input) {
  if (!canOperateInvoices(user)) throw httpError(403, "Firma alanları normal kullanıcı hesabından düzenlenebilir.");
  if (!/^\d+$/.test(String(firmId || ""))) throw httpError(404, "Firma bulunamadı.");
  const rules = normalizeFieldInput(input);
  const existing = await query(`
    SELECT kisa_ad FROM firma WHERE id = $1 AND ${firmAccess("firma.id", "$2")}
  `, [firmId, user.id]);
  if (!existing.rows[0]) throw httpError(404, "Firma bulunamadı.");
  await seedDefaultFields(null, firmId);
  for (const [code, rule] of Object.entries(rules)) {
    await query(`
      INSERT INTO firma_fatura_alani (firma_id, alan_kodu, goster, zorunlu)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (firma_id, alan_kodu)
      DO UPDATE SET goster = EXCLUDED.goster, zorunlu = EXCLUDED.zorunlu, guncellenme = now()
    `, [firmId, code, rule.shown, rule.required]);
  }
  await query(`
    INSERT INTO islem_kaydi (kullanici_id, firma_id, islem, varlik_turu, varlik_id, sonuc, ozet)
    VALUES ($1, $2, 'firma_guncelle', 'firma', $2, 'basarili', $3)
  `, [user.id, firmId, `${existing.rows[0].kisa_ad} fatura alanları güncellendi.`]);
  return fieldRulesForFirm(firmId);
}

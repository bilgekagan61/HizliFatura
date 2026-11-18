import { query } from "./db.mjs";

const DEFAULT_ROWS = [
  ["plaka", false, false],
  ["telefon", true, false],
  ["adres", true, false],
  ["hizmet", false, false],
  ["satis_kanali", false, false],
];

export async function ensureAppSchema() {
  await query("ALTER TABLE kullanici ADD COLUMN IF NOT EXISTS sifre_sifirlama_jetonu text");
  await query("ALTER TABLE kullanici ADD COLUMN IF NOT EXISTS sifre_sifirlama_bitis timestamptz");
  await query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kullanici_sifre_sifirlama') THEN
        ALTER TABLE kullanici
          ADD CONSTRAINT kullanici_sifre_sifirlama
          CHECK (
            (
              sifre_sifirlama_jetonu IS NULL
              AND sifre_sifirlama_bitis IS NULL
            )
            OR (
              sifre_sifirlama_jetonu IS NOT NULL
              AND sifre_sifirlama_jetonu = btrim(sifre_sifirlama_jetonu)
              AND sifre_sifirlama_jetonu <> ''
              AND sifre_sifirlama_bitis IS NOT NULL
            )
          );
      END IF;
    END $$
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS firma_fatura_alani (
      id bigint GENERATED ALWAYS AS IDENTITY,
      firma_id bigint NOT NULL,
      alan_kodu text NOT NULL,
      goster boolean NOT NULL DEFAULT true,
      zorunlu boolean NOT NULL DEFAULT false,
      olusturulma timestamptz NOT NULL DEFAULT now(),
      guncellenme timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT firma_fatura_alani_pkey PRIMARY KEY (id),
      CONSTRAINT firma_fatura_alani_firma_fk FOREIGN KEY (firma_id) REFERENCES firma(id) ON DELETE CASCADE,
      CONSTRAINT firma_fatura_alani_firma_alan UNIQUE (firma_id, alan_kodu),
      CONSTRAINT firma_fatura_alani_alan_kodu CHECK (alan_kodu IN ('plaka', 'telefon', 'satis_kanali', 'hizmet', 'adres')),
      CONSTRAINT firma_fatura_alani_zorunlu CHECK ((zorunlu = false) OR (goster = true))
    )
  `);
  await seedDefaultFields();
}

export async function seedDefaultFields(client = null, firmId = null) {
  const runner = client ? client.query.bind(client) : query;
  await runner(`
    INSERT INTO firma_fatura_alani (firma_id, alan_kodu, goster, zorunlu)
    SELECT firma.id, varsayilan.alan_kodu, varsayilan.goster, varsayilan.zorunlu
    FROM firma
    CROSS JOIN (
      VALUES
        ('plaka'::text, false, false),
        ('telefon'::text, true, false),
        ('adres'::text, true, false),
        ('hizmet'::text, false, false),
        ('satis_kanali'::text, false, false)
    ) AS varsayilan(alan_kodu, goster, zorunlu)
    WHERE ($1::bigint IS NULL OR firma.id = $1)
    ON CONFLICT (firma_id, alan_kodu) DO NOTHING
  `, [firmId]);
}

export { DEFAULT_ROWS };

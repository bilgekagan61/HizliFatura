// Uygulama açılışında ihtiyaç duyulan şema güncellemelerini ve varsayılan alanları hazırlar.
import { query } from "./db.mjs";

const DEFAULT_ROWS = [
  ["plaka", false, false],
  ["telefon", true, false],
  ["adres", true, false],
  ["hizmet", false, false],
  ["satis_kanali", false, false],
];

// Mevcut kurulumlarda gereken tablo ve sütun değişikliklerini uygular.
export async function ensureAppSchema() {
  await query("ALTER TABLE fatura ADD COLUMN IF NOT EXISTS portal_detay jsonb");
  await query("ALTER TABLE fatura ADD COLUMN IF NOT EXISTS fatura_notu text");
  await query("ALTER TABLE fatura ADD COLUMN IF NOT EXISTS resmi_belge_no text");
  await query("ALTER TABLE kullanici ADD COLUMN IF NOT EXISTS sifre_sifirlama_jetonu text");
  await query("ALTER TABLE kullanici ADD COLUMN IF NOT EXISTS sifre_sifirlama_bitis timestamptz");
  await query("ALTER TABLE kullanici ADD COLUMN IF NOT EXISTS silinme_zamani timestamptz");
  await query("ALTER TABLE kullanici ADD COLUMN IF NOT EXISTS baslangic_turu_bekliyor boolean NOT NULL DEFAULT false");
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
    CREATE TABLE IF NOT EXISTS bildirim (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      kullanici_id bigint NOT NULL REFERENCES kullanici(id) ON DELETE CASCADE,
      tur text NOT NULL,
      baslik text NOT NULL,
      mesaj text NOT NULL,
      baglanti text NULL,
      okundu boolean NOT NULL DEFAULT false,
      olusturulma timestamptz NOT NULL DEFAULT now(),
      okunma_zamani timestamptz NULL,
      CONSTRAINT bildirim_tur CHECK (tur IN ('bilgi', 'uyari', 'basari', 'hata')),
      CONSTRAINT bildirim_baslik CHECK (baslik = btrim(baslik) AND baslik <> ''),
      CONSTRAINT bildirim_mesaj CHECK (mesaj = btrim(mesaj) AND mesaj <> ''),
      CONSTRAINT bildirim_baglanti CHECK (baglanti IS NULL OR (baglanti = btrim(baglanti) AND baglanti <> '')),
      CONSTRAINT bildirim_okunma_sonrasi CHECK (okunma_zamani IS NULL OR okunma_zamani >= olusturulma),
      CONSTRAINT bildirim_okunma_tutarliligi CHECK (
        (okundu = false AND okunma_zamani IS NULL)
        OR (okundu = true AND okunma_zamani IS NOT NULL)
      )
    )
  `);
  await query(`
    CREATE INDEX IF NOT EXISTS bildirim_kullanici_okundu_olusturulma_idx
    ON bildirim (kullanici_id, okundu, olusturulma DESC)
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
  await query(`
    CREATE TABLE IF NOT EXISTS kontor_paket_talebi (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      kullanici_id bigint NOT NULL REFERENCES kullanici(id),
      paket text NOT NULL,
      adet integer NOT NULL CHECK (adet > 0),
      durum text NOT NULL DEFAULT 'bekliyor' CHECK (durum IN ('bekliyor', 'onaylandi', 'reddedildi')),
      olusturulma timestamptz NOT NULL DEFAULT now(),
      karar_veren bigint REFERENCES kullanici(id),
      karar_zamani timestamptz
    )
  `);
  await query(`CREATE UNIQUE INDEX IF NOT EXISTS kontor_tek_bekleyen_paket_idx
    ON kontor_paket_talebi (kullanici_id) WHERE durum = 'bekliyor'`);
  await query(`
    CREATE TABLE IF NOT EXISTS kontor_hareket (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      kullanici_id bigint NOT NULL REFERENCES kullanici(id),
      miktar integer NOT NULL,
      fatura_id bigint UNIQUE REFERENCES fatura(id),
      portal_ettn text UNIQUE,
      paket_talebi_id bigint UNIQUE REFERENCES kontor_paket_talebi(id),
      olusturulma timestamptz NOT NULL DEFAULT now(),
      CHECK ((miktar = -1 AND fatura_id IS NOT NULL AND portal_ettn IS NOT NULL AND paket_talebi_id IS NULL)
        OR (miktar > 0 AND fatura_id IS NULL AND portal_ettn IS NULL AND paket_talebi_id IS NOT NULL))
    )
  `);
  await query(`CREATE INDEX IF NOT EXISTS kontor_hareket_kullanici_idx ON kontor_hareket (kullanici_id, id DESC)`);
  await query(`
    CREATE TABLE IF NOT EXISTS kontor_rezervasyon (
      fatura_id bigint PRIMARY KEY REFERENCES fatura(id) ON DELETE CASCADE,
      kullanici_id bigint NOT NULL REFERENCES kullanici(id),
      anahtar uuid NOT NULL,
      bitis timestamptz NOT NULL
    )
  `);
  await query(`CREATE INDEX IF NOT EXISTS kontor_rezervasyon_kullanici_idx ON kontor_rezervasyon (kullanici_id, bitis)`);
  await query(`
    CREATE TABLE IF NOT EXISTS pilot_basvuru (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      ad_soyad text NOT NULL,
      firma_adi text NOT NULL,
      eposta text NOT NULL UNIQUE,
      olusturulma timestamptz NOT NULL DEFAULT now(),
      davet_ozeti text UNIQUE,
      davet_bitis timestamptz,
      hesap_id bigint UNIQUE REFERENCES kullanici(id),
      CHECK ((davet_ozeti IS NULL) = (davet_bitis IS NULL)),
      CHECK (hesap_id IS NULL OR davet_ozeti IS NULL)
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS destek_talebi (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      kullanici_id bigint NOT NULL REFERENCES kullanici(id),
      istek_anahtari uuid NOT NULL,
      konu text NOT NULL CHECK (length(btrim(konu)) BETWEEN 3 AND 120),
      mesaj text NOT NULL CHECK (length(btrim(mesaj)) BETWEEN 10 AND 4000),
      olusturulma timestamptz NOT NULL DEFAULT now(),
      yanit text CHECK (length(btrim(yanit)) BETWEEN 2 AND 4000),
      yanitlayan_id bigint REFERENCES kullanici(id),
      yanit_zamani timestamptz,
      UNIQUE (kullanici_id, istek_anahtari),
      CHECK ((yanit IS NULL) = (yanit_zamani IS NULL)),
      CHECK ((yanitlayan_id IS NULL) = (yanit_zamani IS NULL))
    )
  `);
  await query(`CREATE INDEX IF NOT EXISTS destek_talebi_kullanici_idx ON destek_talebi (kullanici_id, id DESC)`);
  await query(`CREATE INDEX IF NOT EXISTS destek_talebi_acik_idx ON destek_talebi (id DESC) WHERE yanit_zamani IS NULL`);
}

// Firmaların başlangıç fatura alanlarını ortak kurallara göre oluşturur.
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

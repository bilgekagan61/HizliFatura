-- HızlıFatura | PostgreSQL 18
-- Boş bir veritabanında bir kez çalıştırın. Mevcut bir kurulumu güncellemez.
-- Sistem yöneticisi hesabını uygulama ilk açılışta oluşturur.
BEGIN;
SET LOCAL client_encoding = 'UTF8';
SET LOCAL standard_conforming_strings = on;
SET LOCAL search_path = pg_catalog;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')) THEN
    RAISE EXCEPTION 'public şemasında tablo var. Kurulum için boş bir veritabanı kullanın.';
  END IF;
END;
$$;

-- Tetikleyici işlevleri
CREATE FUNCTION public.fatura_silme_kontrol() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF OLD.durum_kod = 'resmi_kesildi' THEN
    RAISE EXCEPTION 'Resmi kesilmiş fatura silinemez'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END;
$$;

CREATE FUNCTION public.set_guncellenme() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  NEW.guncellenme := now();
  RETURN NEW;
END;
$$;

-- Tablolar ve kimlik dizileri
CREATE TABLE public.aktarim (
    id bigint NOT NULL,
    kullanici_id bigint NOT NULL,
    firma_id bigint NOT NULL,
    kaynak text NOT NULL,
    filtre_tarihi date NOT NULL,
    sayfa_bilgisi text,
    okuma_izni boolean,
    cozumlenen_satir_sayisi integer DEFAULT 0 NOT NULL,
    uyari_sayisi integer DEFAULT 0 NOT NULL,
    olusturulma timestamp with time zone DEFAULT now() NOT NULL,
    guncellenme timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT aktarim_kaynak CHECK ((kaynak = ANY (ARRAY['mesaj'::text, 'yapistir'::text, 'csv'::text, 'google_sheets'::text]))),
    CONSTRAINT aktarim_okuma CHECK ((((kaynak = 'google_sheets'::text) AND (okuma_izni IS TRUE)) OR ((kaynak <> 'google_sheets'::text) AND (okuma_izni IS NULL)))),
    CONSTRAINT aktarim_sayfa CHECK ((((kaynak = 'google_sheets'::text) OR (sayfa_bilgisi IS NULL)) AND ((sayfa_bilgisi IS NULL) OR ((sayfa_bilgisi = btrim(sayfa_bilgisi)) AND (sayfa_bilgisi <> ''::text))))),
    CONSTRAINT aktarim_sayilar CHECK (((cozumlenen_satir_sayisi >= 0) AND (uyari_sayisi >= 0)))
);

ALTER TABLE public.aktarim ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.aktarim_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.bildirim (
    id bigint NOT NULL,
    kullanici_id bigint NOT NULL,
    tur text NOT NULL,
    baslik text NOT NULL,
    mesaj text NOT NULL,
    baglanti text,
    okundu boolean DEFAULT false NOT NULL,
    olusturulma timestamp with time zone DEFAULT now() NOT NULL,
    okunma_zamani timestamp with time zone,
    CONSTRAINT bildirim_baglanti CHECK (((baglanti IS NULL) OR ((baglanti = btrim(baglanti)) AND (baglanti <> ''::text)))),
    CONSTRAINT bildirim_baslik CHECK (((baslik = btrim(baslik)) AND (baslik <> ''::text))),
    CONSTRAINT bildirim_mesaj CHECK (((mesaj = btrim(mesaj)) AND (mesaj <> ''::text))),
    CONSTRAINT bildirim_okunma_sonrasi CHECK (((okunma_zamani IS NULL) OR (okunma_zamani >= olusturulma))),
    CONSTRAINT bildirim_okunma_tutarliligi CHECK ((((okundu = false) AND (okunma_zamani IS NULL)) OR ((okundu = true) AND (okunma_zamani IS NOT NULL)))),
    CONSTRAINT bildirim_tur CHECK ((tur = ANY (ARRAY['bilgi'::text, 'uyari'::text, 'basari'::text, 'hata'::text])))
);

ALTER TABLE public.bildirim ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.bildirim_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Fatura taslakları, alıcı bilgileri, tutarlar ve Portal durumları bu tabloda saklanır.
CREATE TABLE public.fatura (
    id bigint NOT NULL,
    aktarim_id bigint,
    kaynak text NOT NULL,
    kesen_firma_id bigint,
    olusturan_kullanici_id bigint NOT NULL,
    durum_kod text NOT NULL,
    fatura_tarihi date NOT NULL,
    belge_turu text,
    alici_turu text,
    alici_ad_soyad text,
    alici_unvan text,
    tc_vkn text,
    adres text,
    sehir text,
    ilce text,
    plaka text,
    telefon text,
    satis_kanali text,
    hizmet text,
    tutar numeric(14,2),
    matrah numeric(14,2),
    kdv_tutari numeric(14,2),
    odenecek_toplam numeric(14,2),
    mukerrer_anahtari text,
    istek_anahtari text NOT NULL,
    gib_ortam text,
    portal_fatura_id text,
    gib_islem_sonucu text,
    gib_gonderim_zamani timestamp with time zone,
    gib_gonderen_kullanici_id bigint,
    olusturulma timestamp with time zone DEFAULT now() NOT NULL,
    guncellenme timestamp with time zone DEFAULT now() NOT NULL,
    portal_detay jsonb,
    resmi_belge_no text,
    fatura_notu text,
    CONSTRAINT fatura_aktarim_kaynak CHECK ((((kaynak = 'manuel'::text) AND (aktarim_id IS NULL)) OR ((kaynak <> 'manuel'::text) AND (aktarim_id IS NOT NULL)))),
    CONSTRAINT fatura_alici_turu CHECK (((alici_turu IS NULL) OR (alici_turu = ANY (ARRAY['kisi'::text, 'firma'::text])))),
    CONSTRAINT fatura_belge_turu CHECK (((belge_turu IS NULL) OR (belge_turu = ANY (ARRAY['e_fatura'::text, 'e_arsiv'::text])))),
    CONSTRAINT fatura_bos_degil CHECK (((btrim(COALESCE(alici_ad_soyad, ''::text)) <> ''::text) OR (btrim(COALESCE(alici_unvan, ''::text)) <> ''::text) OR (tc_vkn IS NOT NULL) OR ((tutar IS NOT NULL) AND (tutar > (0)::numeric)) OR (btrim(COALESCE(adres, ''::text)) <> ''::text) OR (btrim(COALESCE(sehir, ''::text)) <> ''::text) OR (btrim(COALESCE(ilce, ''::text)) <> ''::text) OR (btrim(COALESCE(telefon, ''::text)) <> ''::text) OR (btrim(COALESCE(plaka, ''::text)) <> ''::text) OR (btrim(COALESCE(hizmet, ''::text)) <> ''::text) OR (btrim(COALESCE(satis_kanali, ''::text)) <> ''::text))),
    CONSTRAINT fatura_canli_taslak CHECK (((durum_kod <> 'gib_taslagi'::text) OR (gib_ortam = 'canli'::text))),
    CONSTRAINT fatura_gib_basladi CHECK (((durum_kod <> ALL (ARRAY['gib_kontrol'::text, 'gib_test_taslagi'::text, 'gib_taslagi'::text, 'resmi_kesildi'::text])) OR ((gib_ortam IS NOT NULL) AND (gib_gonderen_kullanici_id IS NOT NULL) AND (gib_gonderim_zamani IS NOT NULL)))),
    CONSTRAINT fatura_gib_henuz_yok CHECK (((durum_kod = ANY (ARRAY['gib_kontrol'::text, 'gib_test_taslagi'::text, 'gib_taslagi'::text, 'resmi_kesildi'::text])) OR ((gib_ortam IS NULL) AND (portal_fatura_id IS NULL) AND (gib_islem_sonucu IS NULL) AND (gib_gonderim_zamani IS NULL) AND (gib_gonderen_kullanici_id IS NULL)))),
    CONSTRAINT fatura_gib_ortam CHECK (((gib_ortam IS NULL) OR (gib_ortam = ANY (ARRAY['test'::text, 'canli'::text])))),
    CONSTRAINT fatura_gib_taslak_no CHECK (((durum_kod <> ALL (ARRAY['gib_test_taslagi'::text, 'gib_taslagi'::text, 'resmi_kesildi'::text])) OR ((portal_fatura_id IS NOT NULL) AND (gib_islem_sonucu IS NOT NULL)))),
    CONSTRAINT fatura_kaynak CHECK ((kaynak = ANY (ARRAY['manuel'::text, 'mesaj'::text, 'yapistir'::text, 'csv'::text, 'google_sheets'::text]))),
    CONSTRAINT fatura_kontrol_disi_tamam CHECK (((durum_kod = 'kontrol'::text) OR ((kesen_firma_id IS NOT NULL) AND (alici_turu IS NOT NULL) AND (tc_vkn IS NOT NULL) AND (tutar IS NOT NULL) AND (tutar > (0)::numeric) AND (((alici_turu = 'kisi'::text) AND (btrim(COALESCE(alici_ad_soyad, ''::text)) <> ''::text)) OR ((alici_turu = 'firma'::text) AND (btrim(COALESCE(alici_unvan, ''::text)) <> ''::text)))))),
    CONSTRAINT fatura_metin_bos_degil CHECK ((((alici_ad_soyad IS NULL) OR ((alici_ad_soyad = btrim(alici_ad_soyad)) AND (alici_ad_soyad <> ''::text))) AND ((alici_unvan IS NULL) OR ((alici_unvan = btrim(alici_unvan)) AND (alici_unvan <> ''::text))) AND ((adres IS NULL) OR ((adres = btrim(adres)) AND (adres <> ''::text))) AND ((sehir IS NULL) OR ((sehir = btrim(sehir)) AND (sehir <> ''::text))) AND ((ilce IS NULL) OR ((ilce = btrim(ilce)) AND (ilce <> ''::text))) AND ((plaka IS NULL) OR ((plaka = btrim(plaka)) AND (plaka <> ''::text))) AND ((telefon IS NULL) OR ((telefon = btrim(telefon)) AND (telefon <> ''::text))) AND ((satis_kanali IS NULL) OR ((satis_kanali = btrim(satis_kanali)) AND (satis_kanali <> ''::text))) AND ((hizmet IS NULL) OR ((hizmet = btrim(hizmet)) AND (hizmet <> ''::text))) AND ((mukerrer_anahtari IS NULL) OR ((mukerrer_anahtari = btrim(mukerrer_anahtari)) AND (mukerrer_anahtari <> ''::text))) AND (istek_anahtari = btrim(istek_anahtari)) AND (istek_anahtari <> ''::text) AND ((portal_fatura_id IS NULL) OR ((portal_fatura_id = btrim(portal_fatura_id)) AND (portal_fatura_id <> ''::text))) AND ((gib_islem_sonucu IS NULL) OR ((gib_islem_sonucu = btrim(gib_islem_sonucu)) AND (gib_islem_sonucu <> ''::text))))),
    CONSTRAINT fatura_tc_vkn_bicim CHECK (((tc_vkn IS NULL) OR (tc_vkn ~ '^[0-9]{10,11}$'::text))),
    CONSTRAINT fatura_tc_vkn_tur CHECK (((tc_vkn IS NULL) OR (alici_turu IS NULL) OR ((alici_turu = 'kisi'::text) AND (tc_vkn ~ '^[0-9]{11}$'::text)) OR ((alici_turu = 'firma'::text) AND (tc_vkn ~ '^[0-9]{10}$'::text)))),
    CONSTRAINT fatura_test_taslak CHECK (((durum_kod <> 'gib_test_taslagi'::text) OR (gib_ortam = 'test'::text))),
    CONSTRAINT fatura_tutarlar CHECK ((((tutar IS NULL) OR (tutar >= (0)::numeric)) AND ((matrah IS NULL) OR (matrah >= (0)::numeric)) AND ((kdv_tutari IS NULL) OR (kdv_tutari >= (0)::numeric)) AND ((odenecek_toplam IS NULL) OR (odenecek_toplam >= (0)::numeric))))
);

-- Uygulamada kullanılan fatura durumlarının ortak kod ve adlarını tutar.
CREATE TABLE public.fatura_durumu (
    kod text NOT NULL,
    ad text NOT NULL,
    sira smallint NOT NULL,
    CONSTRAINT fatura_durumu_ad_bos_degil CHECK (((ad = btrim(ad)) AND (ad <> ''::text))),
    CONSTRAINT fatura_durumu_kod CHECK ((kod ~ '^[a-z0-9_]+$'::text)),
    CONSTRAINT fatura_durumu_sira_pozitif CHECK ((sira > 0))
);

ALTER TABLE public.fatura ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.fatura_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.fatura_uyari (
    id bigint NOT NULL,
    fatura_id bigint NOT NULL,
    alan_adi text NOT NULL,
    uyari_turu text NOT NULL,
    mesaj text NOT NULL,
    olusturulma timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fatura_uyari_alan CHECK ((alan_adi = ANY (ARRAY['kesen_firma'::text, 'fatura_tarihi'::text, 'belge_turu'::text, 'alici_turu'::text, 'alici_ad_soyad'::text, 'alici_unvan'::text, 'tc_vkn'::text, 'adres'::text, 'sehir'::text, 'ilce'::text, 'plaka'::text, 'telefon'::text, 'satis_kanali'::text, 'hizmet'::text, 'tutar'::text, 'matrah'::text, 'kdv_tutari'::text, 'odenecek_toplam'::text, 'satir'::text]))),
    CONSTRAINT fatura_uyari_mesaj CHECK (((mesaj = btrim(mesaj)) AND (mesaj <> ''::text))),
    CONSTRAINT fatura_uyari_tur CHECK ((uyari_turu = ANY (ARRAY['eksik'::text, 'supheli'::text])))
);

ALTER TABLE public.fatura_uyari ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.fatura_uyari_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Faturayı kesen işletmelerin temel bilgilerini tutar.
CREATE TABLE public.firma (
    id bigint NOT NULL,
    kisa_ad text NOT NULL,
    resmi_unvan text NOT NULL,
    vkn text NOT NULL,
    vergi_dairesi text NOT NULL,
    adres text,
    olusturulma timestamp with time zone DEFAULT now() NOT NULL,
    guncellenme timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT firma_metin CHECK (((kisa_ad = btrim(kisa_ad)) AND (kisa_ad <> ''::text) AND (resmi_unvan = btrim(resmi_unvan)) AND (resmi_unvan <> ''::text) AND (vergi_dairesi = btrim(vergi_dairesi)) AND (vergi_dairesi <> ''::text) AND ((adres IS NULL) OR ((adres = btrim(adres)) AND (adres <> ''::text))))),
    CONSTRAINT firma_vkn_bicim CHECK ((vkn ~ '^[0-9]{10}$'::text))
);

-- Firma bazında hangi fatura alanlarının gösterileceğini ve zorunlu olacağını belirler.
CREATE TABLE public.firma_fatura_alani (
    id bigint NOT NULL,
    firma_id bigint NOT NULL,
    alan_kodu text NOT NULL,
    goster boolean DEFAULT true NOT NULL,
    zorunlu boolean DEFAULT false NOT NULL,
    olusturulma timestamp with time zone DEFAULT now() NOT NULL,
    guncellenme timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT firma_fatura_alani_alan_kodu CHECK ((alan_kodu = ANY (ARRAY['plaka'::text, 'telefon'::text, 'satis_kanali'::text, 'hizmet'::text, 'adres'::text]))),
    CONSTRAINT firma_fatura_alani_zorunlu CHECK (((zorunlu = false) OR (goster = true)))
);

ALTER TABLE public.firma_fatura_alani ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.firma_fatura_alani_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE public.firma ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.firma_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Kullanıcı ile yetkili olduğu firmalar arasındaki ilişkiyi kurar.
CREATE TABLE public.firma_kullanici (
    kullanici_id bigint NOT NULL,
    firma_id bigint NOT NULL,
    gonderim_yetkisi boolean DEFAULT false NOT NULL,
    olusturulma timestamp with time zone DEFAULT now() NOT NULL,
    guncellenme timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.gib_hesap (
    id bigint NOT NULL,
    firma_id bigint NOT NULL,
    ortam text NOT NULL,
    hesap_vkn text NOT NULL,
    sifreli_kimlik bytea,
    olusturulma timestamp with time zone DEFAULT now() NOT NULL,
    guncellenme timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT gib_hesap_ortam CHECK ((ortam = ANY (ARRAY['test'::text, 'canli'::text]))),
    CONSTRAINT gib_hesap_sifre CHECK (((sifreli_kimlik IS NULL) OR (octet_length(sifreli_kimlik) > 0))),
    CONSTRAINT gib_hesap_vkn_bicim CHECK ((hesap_vkn ~ '^[0-9]{10}$'::text))
);

ALTER TABLE public.gib_hesap ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.gib_hesap_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.islem_kaydi (
    id bigint NOT NULL,
    olusturulma timestamp with time zone DEFAULT now() NOT NULL,
    kullanici_id bigint,
    firma_id bigint,
    islem text NOT NULL,
    varlik_turu text,
    varlik_id bigint,
    sonuc text NOT NULL,
    ozet text NOT NULL,
    CONSTRAINT islem_kaydi_metin CHECK (((islem = btrim(islem)) AND (islem <> ''::text) AND (ozet = btrim(ozet)) AND (ozet <> ''::text) AND ((varlik_turu IS NULL) OR ((varlik_turu = btrim(varlik_turu)) AND (varlik_turu <> ''::text))))),
    CONSTRAINT islem_kaydi_sonuc CHECK ((sonuc = ANY (ARRAY['basarili'::text, 'reddedildi'::text, 'yetkisiz'::text, 'hata'::text])))
);

ALTER TABLE public.islem_kaydi ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.islem_kaydi_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Kontör yükleme ve kullanım hareketlerinin geçmişini tutar.
CREATE TABLE public.kontor_hareket (
    id bigint NOT NULL,
    kullanici_id bigint NOT NULL,
    miktar integer NOT NULL,
    fatura_id bigint,
    portal_ettn text,
    paket_talebi_id bigint,
    olusturulma timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kontor_hareket_check CHECK ((((miktar = '-1'::integer) AND (fatura_id IS NOT NULL) AND (portal_ettn IS NOT NULL) AND (paket_talebi_id IS NULL)) OR ((miktar > 0) AND (fatura_id IS NULL) AND (portal_ettn IS NULL) AND (paket_talebi_id IS NOT NULL))))
);

ALTER TABLE public.kontor_hareket ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.kontor_hareket_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Kullanıcının paket talebini ve yöneticinin kararını saklar.
CREATE TABLE public.kontor_paket_talebi (
    id bigint NOT NULL,
    kullanici_id bigint NOT NULL,
    paket text NOT NULL,
    adet integer NOT NULL,
    durum text DEFAULT 'bekliyor'::text NOT NULL,
    olusturulma timestamp with time zone DEFAULT now() NOT NULL,
    karar_veren bigint,
    karar_zamani timestamp with time zone,
    CONSTRAINT kontor_paket_talebi_adet_check CHECK ((adet > 0)),
    CONSTRAINT kontor_paket_talebi_durum_check CHECK ((durum = ANY (ARRAY['bekliyor'::text, 'onaylandi'::text, 'reddedildi'::text])))
);

ALTER TABLE public.kontor_paket_talebi ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.kontor_paket_talebi_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Devam eden Portal işlemleri için geçici olarak ayrılan kontörleri tutar.
CREATE TABLE public.kontor_rezervasyon (
    fatura_id bigint NOT NULL,
    kullanici_id bigint NOT NULL,
    anahtar uuid NOT NULL,
    bitis timestamp with time zone NOT NULL
);

-- Hesap bilgilerini, parola özetlerini ve kullanıcı rolünü saklar.
CREATE TABLE public.kullanici (
    id bigint NOT NULL,
    kullanici_adi text,
    eposta text,
    parola_ozeti text NOT NULL,
    rol_id text NOT NULL,
    olusturulma timestamp with time zone DEFAULT now() NOT NULL,
    guncellenme timestamp with time zone DEFAULT now() NOT NULL,
    ad_soyad text,
    sifre_sifirlama_jetonu text,
    sifre_sifirlama_bitis timestamp with time zone,
    silinme_zamani timestamp with time zone,
    baslangic_turu_bekliyor boolean DEFAULT false NOT NULL,
    CONSTRAINT kullanici_ad_soyad CHECK (((ad_soyad IS NULL) OR ((ad_soyad = btrim(ad_soyad)) AND (ad_soyad <> ''::text)))),
    CONSTRAINT kullanici_eposta_bicim CHECK (((eposta IS NULL) OR (eposta ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'::text))),
    CONSTRAINT kullanici_giris_var CHECK (((kullanici_adi IS NOT NULL) OR (eposta IS NOT NULL))),
    CONSTRAINT kullanici_metin CHECK ((((kullanici_adi IS NULL) OR ((kullanici_adi = btrim(kullanici_adi)) AND (kullanici_adi <> ''::text))) AND ((eposta IS NULL) OR ((eposta = btrim(eposta)) AND (eposta <> ''::text))) AND (parola_ozeti = btrim(parola_ozeti)) AND (parola_ozeti <> ''::text))),
    CONSTRAINT kullanici_sifre_sifirlama CHECK ((((sifre_sifirlama_jetonu IS NULL) AND (sifre_sifirlama_bitis IS NULL)) OR ((sifre_sifirlama_jetonu IS NOT NULL) AND (sifre_sifirlama_jetonu = btrim(sifre_sifirlama_jetonu)) AND (sifre_sifirlama_jetonu <> ''::text) AND (sifre_sifirlama_bitis IS NOT NULL))))
);

ALTER TABLE public.kullanici ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.kullanici_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.pilot_basvuru (
    id bigint NOT NULL,
    ad_soyad text NOT NULL,
    firma_adi text NOT NULL,
    eposta text NOT NULL,
    olusturulma timestamp with time zone DEFAULT now() NOT NULL,
    davet_ozeti text,
    davet_bitis timestamp with time zone,
    hesap_id bigint,
    CONSTRAINT pilot_basvuru_check CHECK (((davet_ozeti IS NULL) = (davet_bitis IS NULL))),
    CONSTRAINT pilot_basvuru_check1 CHECK (((hesap_id IS NULL) OR (davet_ozeti IS NULL)))
);

ALTER TABLE public.pilot_basvuru ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.pilot_basvuru_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Sistem yöneticisi ve normal kullanıcı için ortak rol tanımlarını saklar.
CREATE TABLE public.rol (
    kod text NOT NULL,
    ad text NOT NULL,
    CONSTRAINT rol_ad_bos_degil CHECK (((ad = btrim(ad)) AND (ad <> ''::text))),
    CONSTRAINT rol_kod_bicim CHECK ((kod ~ '^[a-z0-9_]+$'::text)),
    CONSTRAINT rol_uygulama_kodu CHECK (kod IN ('sistem_yoneticisi', 'firma_yoneticisi'))
);

CREATE TABLE public.sistem_ayari (
    anahtar text NOT NULL,
    deger text NOT NULL,
    guncelleyen_kullanici_id bigint,
    guncellenme timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sistem_ayari_metin CHECK (((anahtar ~ '^[a-z0-9_]+$'::text) AND (deger = btrim(deger)) AND (deger <> ''::text)))
);

CREATE TABLE public.yedek_kaydi (
    id bigint NOT NULL,
    basladi_at timestamp with time zone DEFAULT now() NOT NULL,
    bitti_at timestamp with time zone,
    durum text NOT NULL,
    ozet text,
    baslatan_kullanici_id bigint,
    CONSTRAINT yedek_durum CHECK ((durum = ANY (ARRAY['suruyor'::text, 'basarili'::text, 'basarisiz'::text]))),
    CONSTRAINT yedek_ozet CHECK (((ozet IS NULL) OR ((ozet = btrim(ozet)) AND (ozet <> ''::text)))),
    CONSTRAINT yedek_suruyor CHECK ((((durum = 'suruyor'::text) AND (bitti_at IS NULL)) OR ((durum <> 'suruyor'::text) AND (bitti_at IS NOT NULL)))),
    CONSTRAINT yedek_zaman CHECK (((bitti_at IS NULL) OR (bitti_at >= basladi_at)))
);

ALTER TABLE public.yedek_kaydi ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.yedek_kaydi_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Kullanıcının destek konusunu ve yönetici yanıtını saklar.
CREATE TABLE public.destek_talebi (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kullanici_id bigint NOT NULL,
    istek_anahtari uuid NOT NULL,
    konu text NOT NULL CHECK (length(btrim(konu)) BETWEEN 3 AND 120),
    mesaj text NOT NULL CHECK (length(btrim(mesaj)) BETWEEN 10 AND 4000),
    olusturulma timestamptz NOT NULL DEFAULT now(),
    yanit text CHECK (length(btrim(yanit)) BETWEEN 2 AND 4000),
    yanitlayan_id bigint,
    yanit_zamani timestamptz,
    UNIQUE (kullanici_id, istek_anahtari),
    CHECK ((yanit IS NULL) = (yanit_zamani IS NULL)),
    CHECK ((yanitlayan_id IS NULL) = (yanit_zamani IS NULL))
);
CREATE INDEX destek_talebi_kullanici_idx ON public.destek_talebi (kullanici_id, id DESC);
CREATE INDEX destek_talebi_acik_idx ON public.destek_talebi (id DESC) WHERE yanit_zamani IS NULL;

-- Anahtarlar ve benzersizlik kuralları
ALTER TABLE ONLY public.aktarim
    ADD CONSTRAINT aktarim_id_kaynak UNIQUE (id, kaynak);

ALTER TABLE ONLY public.aktarim
    ADD CONSTRAINT aktarim_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.bildirim
    ADD CONSTRAINT bildirim_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.fatura_durumu
    ADD CONSTRAINT fatura_durumu_ad_benzersiz UNIQUE (ad);

ALTER TABLE ONLY public.fatura_durumu
    ADD CONSTRAINT fatura_durumu_pkey PRIMARY KEY (kod);

ALTER TABLE ONLY public.fatura_durumu
    ADD CONSTRAINT fatura_durumu_sira_benzersiz UNIQUE (sira);

ALTER TABLE ONLY public.fatura
    ADD CONSTRAINT fatura_istek_benzersiz UNIQUE (istek_anahtari);

ALTER TABLE ONLY public.fatura
    ADD CONSTRAINT fatura_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.fatura_uyari
    ADD CONSTRAINT fatura_uyari_alan_benzersiz UNIQUE (fatura_id, alan_adi);

ALTER TABLE ONLY public.fatura_uyari
    ADD CONSTRAINT fatura_uyari_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.firma_fatura_alani
    ADD CONSTRAINT firma_fatura_alani_firma_alan UNIQUE (firma_id, alan_kodu);

ALTER TABLE ONLY public.firma_fatura_alani
    ADD CONSTRAINT firma_fatura_alani_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.firma_kullanici
    ADD CONSTRAINT firma_kullanici_pk PRIMARY KEY (kullanici_id, firma_id);

ALTER TABLE ONLY public.firma
    ADD CONSTRAINT firma_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.firma
    ADD CONSTRAINT firma_vkn_benzersiz UNIQUE (vkn);

ALTER TABLE ONLY public.gib_hesap
    ADD CONSTRAINT gib_hesap_firma_ortam_benzersiz UNIQUE (firma_id, ortam);

ALTER TABLE ONLY public.gib_hesap
    ADD CONSTRAINT gib_hesap_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.islem_kaydi
    ADD CONSTRAINT islem_kaydi_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.kontor_hareket
    ADD CONSTRAINT kontor_hareket_fatura_id_key UNIQUE (fatura_id);

ALTER TABLE ONLY public.kontor_hareket
    ADD CONSTRAINT kontor_hareket_paket_talebi_id_key UNIQUE (paket_talebi_id);

ALTER TABLE ONLY public.kontor_hareket
    ADD CONSTRAINT kontor_hareket_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.kontor_hareket
    ADD CONSTRAINT kontor_hareket_portal_ettn_key UNIQUE (portal_ettn);

ALTER TABLE ONLY public.kontor_paket_talebi
    ADD CONSTRAINT kontor_paket_talebi_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.kontor_rezervasyon
    ADD CONSTRAINT kontor_rezervasyon_pkey PRIMARY KEY (fatura_id);

ALTER TABLE ONLY public.kullanici
    ADD CONSTRAINT kullanici_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pilot_basvuru
    ADD CONSTRAINT pilot_basvuru_davet_ozeti_key UNIQUE (davet_ozeti);

ALTER TABLE ONLY public.pilot_basvuru
    ADD CONSTRAINT pilot_basvuru_eposta_key UNIQUE (eposta);

ALTER TABLE ONLY public.pilot_basvuru
    ADD CONSTRAINT pilot_basvuru_hesap_id_key UNIQUE (hesap_id);

ALTER TABLE ONLY public.pilot_basvuru
    ADD CONSTRAINT pilot_basvuru_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rol
    ADD CONSTRAINT rol_ad_benzersiz UNIQUE (ad);

ALTER TABLE ONLY public.rol
    ADD CONSTRAINT rol_pkey PRIMARY KEY (kod);

ALTER TABLE ONLY public.sistem_ayari
    ADD CONSTRAINT sistem_ayari_pkey PRIMARY KEY (anahtar);

ALTER TABLE ONLY public.yedek_kaydi
    ADD CONSTRAINT yedek_kaydi_pkey PRIMARY KEY (id);

-- Sorgu indeksleri
CREATE INDEX aktarim_firma_tarih_idx ON public.aktarim USING btree (firma_id, filtre_tarihi DESC, id DESC);

CREATE INDEX aktarim_kullanici_idx ON public.aktarim USING btree (kullanici_id);

CREATE INDEX bildirim_kullanici_okundu_olusturulma_idx ON public.bildirim USING btree (kullanici_id, okundu, olusturulma DESC);

CREATE INDEX fatura_aktarim_idx ON public.fatura USING btree (aktarim_id) WHERE (aktarim_id IS NOT NULL);

CREATE INDEX fatura_firma_durum_idx ON public.fatura USING btree (kesen_firma_id, durum_kod);

CREATE INDEX fatura_gonderen_idx ON public.fatura USING btree (gib_gonderen_kullanici_id) WHERE (gib_gonderen_kullanici_id IS NOT NULL);

CREATE INDEX fatura_liste_idx ON public.fatura USING btree (kesen_firma_id, fatura_tarihi DESC, id DESC);

CREATE UNIQUE INDEX fatura_mukerrer_benzersiz ON public.fatura USING btree (kesen_firma_id, mukerrer_anahtari) WHERE ((mukerrer_anahtari IS NOT NULL) AND (kesen_firma_id IS NOT NULL));

CREATE INDEX fatura_olusturan_idx ON public.fatura USING btree (olusturan_kullanici_id);

CREATE INDEX fatura_olusturulma_idx ON public.fatura USING btree (olusturulma);

CREATE INDEX fatura_plaka_idx ON public.fatura USING btree (plaka) WHERE (plaka IS NOT NULL);

CREATE UNIQUE INDEX fatura_portal_benzersiz ON public.fatura USING btree (portal_fatura_id) WHERE (portal_fatura_id IS NOT NULL);

CREATE INDEX fatura_tarih_idx ON public.fatura USING btree (fatura_tarihi);

CREATE INDEX fatura_tc_idx ON public.fatura USING btree (tc_vkn) WHERE (tc_vkn IS NOT NULL);

CREATE INDEX fatura_telefon_idx ON public.fatura USING btree (telefon) WHERE (telefon IS NOT NULL);

CREATE UNIQUE INDEX firma_kisa_ad_benzersiz ON public.firma USING btree (lower(kisa_ad));

CREATE INDEX firma_kullanici_firma_idx ON public.firma_kullanici USING btree (firma_id);

CREATE INDEX islem_kaydi_firma_idx ON public.islem_kaydi USING btree (firma_id, olusturulma DESC);

CREATE INDEX islem_kaydi_kullanici_idx ON public.islem_kaydi USING btree (kullanici_id, olusturulma DESC);

CREATE INDEX islem_kaydi_varlik_idx ON public.islem_kaydi USING btree (varlik_turu, varlik_id);

CREATE INDEX islem_kaydi_zaman_idx ON public.islem_kaydi USING btree (olusturulma DESC);

CREATE INDEX kontor_hareket_kullanici_idx ON public.kontor_hareket USING btree (kullanici_id, id DESC);

CREATE INDEX kontor_rezervasyon_kullanici_idx ON public.kontor_rezervasyon USING btree (kullanici_id, bitis);

CREATE UNIQUE INDEX kontor_tek_bekleyen_paket_idx ON public.kontor_paket_talebi USING btree (kullanici_id) WHERE (durum = 'bekliyor'::text);

CREATE UNIQUE INDEX kullanici_adi_benzersiz ON public.kullanici USING btree (lower(kullanici_adi)) WHERE (kullanici_adi IS NOT NULL);

CREATE UNIQUE INDEX kullanici_eposta_benzersiz ON public.kullanici USING btree (lower(eposta)) WHERE (eposta IS NOT NULL);

CREATE INDEX kullanici_rol_idx ON public.kullanici USING btree (rol_id);

CREATE UNIQUE INDEX kullanici_tek_sistem_yoneticisi_idx ON public.kullanici (rol_id) WHERE rol_id = 'sistem_yoneticisi';

CREATE INDEX sistem_ayari_kullanici_idx ON public.sistem_ayari USING btree (guncelleyen_kullanici_id);

CREATE INDEX yedek_kaydi_kullanici_idx ON public.yedek_kaydi USING btree (baslatan_kullanici_id);

CREATE INDEX yedek_kaydi_zaman_idx ON public.yedek_kaydi USING btree (basladi_at DESC);

-- Tetikleyiciler
CREATE TRIGGER aktarim_guncellenme BEFORE UPDATE ON public.aktarim FOR EACH ROW EXECUTE FUNCTION public.set_guncellenme();

CREATE TRIGGER fatura_guncellenme BEFORE UPDATE ON public.fatura FOR EACH ROW EXECUTE FUNCTION public.set_guncellenme();

CREATE TRIGGER fatura_resmi_silinemez BEFORE DELETE ON public.fatura FOR EACH ROW EXECUTE FUNCTION public.fatura_silme_kontrol();

CREATE TRIGGER firma_guncellenme BEFORE UPDATE ON public.firma FOR EACH ROW EXECUTE FUNCTION public.set_guncellenme();

CREATE TRIGGER firma_kullanici_guncellenme BEFORE UPDATE ON public.firma_kullanici FOR EACH ROW EXECUTE FUNCTION public.set_guncellenme();

CREATE TRIGGER gib_hesap_guncellenme BEFORE UPDATE ON public.gib_hesap FOR EACH ROW EXECUTE FUNCTION public.set_guncellenme();

CREATE TRIGGER kullanici_guncellenme BEFORE UPDATE ON public.kullanici FOR EACH ROW EXECUTE FUNCTION public.set_guncellenme();

CREATE TRIGGER sistem_ayari_guncellenme BEFORE UPDATE ON public.sistem_ayari FOR EACH ROW EXECUTE FUNCTION public.set_guncellenme();

-- Tablo ilişkileri
ALTER TABLE ONLY public.aktarim
    ADD CONSTRAINT aktarim_firma_fk FOREIGN KEY (firma_id) REFERENCES public.firma(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.aktarim
    ADD CONSTRAINT aktarim_kullanici_fk FOREIGN KEY (kullanici_id) REFERENCES public.kullanici(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.bildirim
    ADD CONSTRAINT bildirim_kullanici_id_fkey FOREIGN KEY (kullanici_id) REFERENCES public.kullanici(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.fatura
    ADD CONSTRAINT fatura_aktarim_fk FOREIGN KEY (aktarim_id, kaynak) REFERENCES public.aktarim(id, kaynak) ON DELETE RESTRICT;

ALTER TABLE ONLY public.fatura
    ADD CONSTRAINT fatura_durum_fk FOREIGN KEY (durum_kod) REFERENCES public.fatura_durumu(kod) ON DELETE RESTRICT;

ALTER TABLE ONLY public.fatura
    ADD CONSTRAINT fatura_gonderen_fk FOREIGN KEY (gib_gonderen_kullanici_id) REFERENCES public.kullanici(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.fatura
    ADD CONSTRAINT fatura_kesen_firma_fk FOREIGN KEY (kesen_firma_id) REFERENCES public.firma(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.fatura
    ADD CONSTRAINT fatura_olusturan_fk FOREIGN KEY (olusturan_kullanici_id) REFERENCES public.kullanici(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.fatura_uyari
    ADD CONSTRAINT fatura_uyari_fatura_fk FOREIGN KEY (fatura_id) REFERENCES public.fatura(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.firma_fatura_alani
    ADD CONSTRAINT firma_fatura_alani_firma_fk FOREIGN KEY (firma_id) REFERENCES public.firma(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.firma_kullanici
    ADD CONSTRAINT firma_kullanici_firma_fk FOREIGN KEY (firma_id) REFERENCES public.firma(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.firma_kullanici
    ADD CONSTRAINT firma_kullanici_kullanici_fk FOREIGN KEY (kullanici_id) REFERENCES public.kullanici(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.gib_hesap
    ADD CONSTRAINT gib_hesap_firma_fk FOREIGN KEY (firma_id) REFERENCES public.firma(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.islem_kaydi
    ADD CONSTRAINT islem_kaydi_firma_fk FOREIGN KEY (firma_id) REFERENCES public.firma(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.islem_kaydi
    ADD CONSTRAINT islem_kaydi_kullanici_fk FOREIGN KEY (kullanici_id) REFERENCES public.kullanici(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.kontor_hareket
    ADD CONSTRAINT kontor_hareket_fatura_id_fkey FOREIGN KEY (fatura_id) REFERENCES public.fatura(id);

ALTER TABLE ONLY public.kontor_hareket
    ADD CONSTRAINT kontor_hareket_kullanici_id_fkey FOREIGN KEY (kullanici_id) REFERENCES public.kullanici(id);

ALTER TABLE ONLY public.kontor_hareket
    ADD CONSTRAINT kontor_hareket_paket_talebi_id_fkey FOREIGN KEY (paket_talebi_id) REFERENCES public.kontor_paket_talebi(id);

ALTER TABLE ONLY public.kontor_paket_talebi
    ADD CONSTRAINT kontor_paket_talebi_karar_veren_fkey FOREIGN KEY (karar_veren) REFERENCES public.kullanici(id);

ALTER TABLE ONLY public.kontor_paket_talebi
    ADD CONSTRAINT kontor_paket_talebi_kullanici_id_fkey FOREIGN KEY (kullanici_id) REFERENCES public.kullanici(id);

ALTER TABLE ONLY public.kontor_rezervasyon
    ADD CONSTRAINT kontor_rezervasyon_fatura_id_fkey FOREIGN KEY (fatura_id) REFERENCES public.fatura(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.kontor_rezervasyon
    ADD CONSTRAINT kontor_rezervasyon_kullanici_id_fkey FOREIGN KEY (kullanici_id) REFERENCES public.kullanici(id);

ALTER TABLE ONLY public.kullanici
    ADD CONSTRAINT kullanici_rol_fk FOREIGN KEY (rol_id) REFERENCES public.rol(kod) ON DELETE RESTRICT;

ALTER TABLE ONLY public.destek_talebi
    ADD CONSTRAINT destek_talebi_kullanici_fk FOREIGN KEY (kullanici_id) REFERENCES public.kullanici(id),
    ADD CONSTRAINT destek_talebi_yanitlayan_fk FOREIGN KEY (yanitlayan_id) REFERENCES public.kullanici(id);

ALTER TABLE ONLY public.pilot_basvuru
    ADD CONSTRAINT pilot_basvuru_hesap_id_fkey FOREIGN KEY (hesap_id) REFERENCES public.kullanici(id);

ALTER TABLE ONLY public.sistem_ayari
    ADD CONSTRAINT sistem_ayari_kullanici_fk FOREIGN KEY (guncelleyen_kullanici_id) REFERENCES public.kullanici(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.yedek_kaydi
    ADD CONSTRAINT yedek_kaydi_kullanici_fk FOREIGN KEY (baslatan_kullanici_id) REFERENCES public.kullanici(id) ON DELETE SET NULL;

-- Uygulamanın beklediği sabit kodlar
INSERT INTO public.rol (kod, ad) VALUES
    ('sistem_yoneticisi', 'Sistem Yöneticisi'),
    ('firma_yoneticisi', 'Normal Kullanıcı');

INSERT INTO public.fatura_durumu (kod, ad, sira) VALUES
    ('kontrol', 'Kontrol', 1),
    ('hazir', 'Hazır', 2),
    ('gib_kontrol', 'GİB Kontrol', 3),
    ('gib_test_taslagi', 'GİB Test Taslağı', 4),
    ('gib_taslagi', 'GİB Taslağı', 5),
    ('resmi_kesildi', 'Resmi Kesildi', 6);

COMMIT;

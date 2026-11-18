# HızlıFatura

HızlıFatura, yoğun fatura operasyonlarında manuel ve toplu kayıt oluşturmayı hızlandırmak için geliştirilen web tabanlı bir fatura yönetim uygulamasıdır.

## Özellikler

- Kullanıcı giriş ekranı, operasyon ana sayfası, hesap ve yardım sayfaları
- Manuel fatura oluşturma
- Metin ve Google Sheets verilerinden toplu kayıt hazırlama
- Firma bazlı fatura ayrımı
- Eksik alan ve veri biçimi kontrolleri
- Fatura arşivi ve toplu işlemler
- GİB e-Arşiv Portal test/üretim taslak bağlantısı
- Masaüstü ve mobil uyumlu arayüz

## Kullanılan teknolojiler

- JavaScript
- Node.js
- HTML ve CSS
- PostgreSQL

Veriler önceden hazırlanmış tablolara yazılır: `aktarim`, `fatura`, `fatura_durumu`, `fatura_uyari`, `firma`, `firma_kullanici`, `gib_hesap`, `islem_kaydi`, `kullanici`, `rol`, `sistem_ayari`, `yedek_kaydi`. Uygulama yeni tablo açmaz.

## Yerelde çalıştırma

1. Node.js kurulu olmalıdır. PostgreSQL'de `hizlifatura` veritabanı ve mevcut tablolar hazır olmalıdır.
2. Proje klasöründe bağımlılıkları yükleyin:

   ```bash
   npm install
   ```

3. `.env.example` dosyasını `.env` adıyla kopyalayın. `DATABASE_URL` ve en az 8 karakterli `APP_BOOTSTRAP_PASSWORD` değerlerini yerelde doldurun. `.env` depoya eklenmez.
4. Uygulamayı başlatın:

   ```bash
   npm start
   ```

5. Tarayıcıdan `http://127.0.0.1:8787` adresini açın.

Çift tık: `HizliFatura.bat` veya masaüstü kısayolu.

`kullanici` tablosu boşsa ilk açılışta iki sistem yöneticisi oluşturulur: `bilge@hizlifatura.local` (Bilge Kağan) ve `elif@hizlifatura.local` (Elif Kara). İkisinin parolası `APP_BOOTSTRAP_PASSWORD` değeridir. Giriş httpOnly çerezle sunucuda doğrulanır. `goruntuleme` rolü kayıt yazamaz.

## API

- `GET`, `POST` ve `DELETE /api/oturum` — oturum
- `GET` ve `POST /api/firmalar`, `PUT` ve `DELETE /api/firmalar/:id`
- `GET` ve `POST /api/faturalar`, `PUT` ve `DELETE /api/faturalar/:id` — liste sorgusu: `q`, `firmaId`, `baslangic`, `bitis`
- `PUT /api/hesap` — mevcut parolayı doğrular ve yeni parolayı kaydeder
- `GET /api/kullanicilar` — kullanıcılar

## Kontroller

```bash
npm run check
npm test
```

Sayfalar `public/` altındadır. Veritabanı, oturum, fatura ve GİB kodu `server/` altındadır. Kökteki `server.mjs` statik dosyayı yayınlar ve API isteklerini bu modüllere bırakır.

Depo özeldir. Ekip arkadaşları **Settings → Collaborators → Add people** bölümünden GitHub kullanıcı adlarıyla eklenebilir.

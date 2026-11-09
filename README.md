# HızlıFatura

HızlıFatura, yoğun fatura operasyonlarında manuel ve toplu kayıt oluşturmayı hızlandırmak için geliştirilen web tabanlı bir fatura yönetim uygulamasıdır.

## Özellikler

- Kullanıcı giriş ekranı ve operasyon ana sayfası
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
- SQLite

## Yerelde çalıştırma

1. Node.js kurulu olmalıdır.
2. Proje klasöründe bağımlılıkları yükleyin:

   ```bash
   npm install
   ```

3. Örnek ayar dosyasını `.env` adıyla kopyalayın ve gerekli değerleri düzenleyin.
4. Uygulamayı başlatın:

   ```bash
   npm start
   ```

5. Tarayıcıdan `http://127.0.0.1:8787` adresini açın.

## Kontroller

```bash
npm run check
npm test
```

Giriş ekranı şu anda arayüz ön izlemesi olarak çalışmaktadır. Gerçek kullanıcı doğrulaması ve yetkilendirme, veritabanı geliştirmesiyle tamamlanacaktır.

Önceki prototipten aktarılan kararlar ve bilinen ayrıştırma sorunları [önceki aşamalar notunda](docs/onceki-asamalar.md) tutulmaktadır.

Depo özeldir. Ekip arkadaşları **Settings → Collaborators → Add people** bölümünden GitHub kullanıcı adlarıyla eklenebilir.

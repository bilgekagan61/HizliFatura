# HızlıFatura

HızlıFatura, yoğun fatura operasyonlarında manuel ve toplu kayıt oluşturmayı hızlandırmak için geliştirilen web tabanlı bir fatura yönetim uygulamasıdır.

## Özellikler

- Kullanıcı giriş ekranı, operasyon ana sayfası, hesap ve yardım sayfaları
- Manuel fatura oluşturma
- Ham metinden veya tablodan kopyalanıp yapıştırılan hücrelerle toplu kayıt hazırlama
- Toplu işlemlerde ortak hizmet açıklaması ve fatura notuna plaka ile telefon aktarımı
- Toplu kayıtlarda görünür satır uyarıları, durum filtreleri, firma seçimi, ayrıntılı düzeltme ve ilk 100 hazır kaydı seçme
- Firma bazlı fatura ayrımı
- Eksik alan ve veri biçimi kontrolleri
- Fatura arşivi ve toplu işlemler
- GİB e-Arşiv Portal test/üretim taslak bağlantısı
- Kontör bakiyesi, paket talepleri ve resmi onay doğrulaması
- Masaüstü ve mobil uyumlu arayüz

## Kullanılan teknolojiler

- JavaScript
- Node.js
- HTML ve CSS
- PostgreSQL

Uygulama, önceden hazırlanmış PostgreSQL şemasını kullanır. Başlangıçta uygulamanın ihtiyaç duyduğu ek alanları ve bildirim, firma alanı, kontör tablolarını oluşturur.

## Yerelde çalıştırma

Aynı Neon bulut veritabanına iki bilgisayardan bağlanmak için [Neon kurulum ve taşıma adımlarını](NEON_KURULUM.md) izleyin. Bulut bağlantısında yerel PostgreSQL sunucusu gerekmez.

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
- `GET /api/hesap/oturumlar` - yalnızca giriş yapan kullanıcının aktif oturumları; tarayıcı/sistem, bağlantı adresi, giriş ve son etkinlik zamanı, mevcut oturum işareti
- `DELETE /api/hesap/oturumlar/:id` - kullanıcıya ait tek oturumu kapatır; mevcut oturum kapatılırsa çerezi de temizler
- `DELETE /api/hesap/oturumlar` - mevcut oturumu koruyarak aynı kullanıcının diğer tüm oturumlarını kapatır

## Güvenlik

Hesabım → Aktif oturumlar bölümünde kendi oturumlarınız listelenir. Her oturum tek tek veya mevcut oturum korunarak diğerleri topluca kapatılabilir; kapatılan oturum sonraki API isteğinde giriş ister. Liste bölüme girildiğinde veya Yenile ile güncellenir; süresi dolan oturumlar gösterilmez. Oturum yönetimi kimlikleri giriş çerezindeki gizli jetondan bağımsızdır ve giriş yapmak için kullanılamaz. Oturumlar sunucu belleğinde tutulur ve uygulama yeniden başladığında kapanır. Tarayıcı/sistem bilgisi tarayıcının bildirdiği bilgiden türetilir; bağlantı adresi sunucunun doğrudan gördüğü adrestir (ters vekil varsa vekilin adresi olabilir).

- E-posta ile parola sıfırlama henüz bağlı değildir. Giriş ekranı hesap varlığını veya sıfırlama bağlantısını açıklamaz. Yönetici, **Hesabım → Güvenlik → Kullanıcı parolasını sıfırla** bölümünden kendi parolasını doğrulayarak bağlantı oluşturur.
- Sıfırlama bağlantıları 30 dakika geçerlidir; yalnızca özeti saklanır ve aynı bağlantı eşzamanlı isteklerde de bir kez kullanılabilir. Önceki sürümün bağlantıları kabul edilmez.
- Parola değişikliği ve sıfırlama tüm mevcut kullanıcı oturumlarını kapatır. Parola değişikliği bekleyen sıfırlama bağlantısını da iptal eder. Oturumlar 30 dakika işlem yapılmadığında sona erer.
- Girişte hesap ve bağlantı adresi bazında deneme sınırı uygulanır. Yazma isteklerinde `X-HF-Request: 1` başlığı, izin verilen kaynak ve JSON gövde doğrulaması uygulanır. İç sunucu hataları istemciye açıklanmaz.
- Yerelde `127.0.0.1` ve `localhost` kabul edilir. HTTPS üzerinden yayımlamada `APP_ORIGIN=https://uygulama-adresiniz` tanımlayın; bu değer izin verilen adresi sabitler ve oturum çerezine `Secure` ekler. Uygulama yerelde dinlemeye devam eder; HTTPS için ters vekil gerekir. Yönlendirilmiş başlıklar güvenilir kaynak sayılmaz.
- CSV dışa aktarmada formül başlangıçları etkisizleştirilir. GİB Portal işlemleri, işlem sırasında girilen firma hesabıyla yapılır.

## Kontroller

Manuel fatura formundaki firma bilgileri salt okunurdur; kalıcı firma değişiklikleri Firmalar ekranında yapılır. Alan uyarıları formda gösterilir; kontrol bekleyen taslakların kaydı açık kullanıcı onayı gerektirir. Kaydetme boyunca form kilitlenir ve sonuç mesajı Faturalar ekranında gösterilir. Firmalar ekranında otomatik kaydetme durumu ve hata sonrası tekrar deneme, istatistiklerde yüklenme/hata durumları bulunur. Genel bildirimler kullanıcı kapatana kadar görünür kalır.

Ertelenen canlı testler ve güvenlik kontrolleri [TEST_PLANI.md](TEST_PLANI.md) dosyasında takip edilir.

```bash
npm run check
npm test
```

Sayfalar `public/` altındadır. Veritabanı, oturum, fatura ve GİB kodu `server/` altındadır. Kökteki `server.mjs` statik dosyayı yayınlar ve API isteklerini bu modüllere bırakır.

Depo özeldir. Ekip arkadaşları **Settings → Collaborators → Add people** bölümünden GitHub kullanıcı adlarıyla eklenebilir.

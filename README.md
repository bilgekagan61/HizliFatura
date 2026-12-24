# HızlıFatura

HızlıFatura, yoğun fatura operasyonlarında manuel ve toplu kayıt oluşturmayı hızlandırmak için geliştirilen web tabanlı bir fatura yönetim uygulamasıdır.

[Veritabanı kurulumu](#boş-veritabanını-hazırlama) · [Yerel kurulum](#yerelde-çalıştırma) · [API](#api) · [Güvenlik](#güvenlik) · [Testler](#testler) · [Dosya yapısı](#dosya-yapısı)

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
- Kontör bakiyesi ve paket talepleri. Canlı Portal gönderimi kullanılabilir bakiye gerektirir. Doğrulanıp kaydedilen her canlı taslak 1 kontör kullanır. Test taslakları ücretsizdir. Resmi onay sorgusu yalnızca belge durumunu günceller.
- Masaüstü ve mobil uyumlu arayüz

## Kullanılan teknolojiler

| Teknoloji | Projedeki görevi |
|---|---|
| HTML ve CSS | Fatura formlarını, tabloları ve farklı ekran genişliklerine uyum sağlayan sayfa düzenini oluşturur. |
| JavaScript | Tarayıcıda form alanlarını kontrol eder, toplu kayıtları çözümler ve Fetch API üzerinden sunucuyla JSON alışverişi yapar. |
| Node.js 24 | HTTP sunucusunu çalıştırır. Oturumları, erişim izinlerini ve fatura işlemlerini yönetir. |
| PostgreSQL 18 ve `pg` | Firma, kullanıcı ve fatura kayıtlarını saklar. Node.js, `pg` üzerinden parametreli sorgular çalıştırır. |
| `fatura` | GİB e-Arşiv Portalı ile taslak ve belge durumu işlemlerinde kullanılır. |
| `html2pdf.js` ve Lucide | Tarayıcıda PDF çıktısı ve arayüz simgeleri sağlar. |

PostgreSQL 18 için [schema.sql](schema.sql) dosyası 19 tabloyu, anahtarları, kısıtlamaları, indeksleri ve tetikleyicileri oluşturur. Başlangıç verileri iki kullanıcı rolü ve altı fatura durumuyla sınırlıdır. Kullanıcılar, parolalar, firmalar ve faturalar dosyada yer almaz.

## Boş veritabanını hazırlama

**Mevcut Neon veritabanını kullananlar bu adımı atlamalıdır.** Aşağıdaki komutlar yeni bir yerel kurulum içindir. Proje klasöründe çalıştırın. PostgreSQL araçları PATH'te olmalı ve yerel PostgreSQL servisi çalışmalıdır. Yönetici hesabınız farklıysa `postgres` yerine kendi PostgreSQL kullanıcı adınızı yazın.

```bash
createdb -h 127.0.0.1 -p 5432 -U postgres -E UTF8 hizlifatura
psql -X -h 127.0.0.1 -p 5432 -U postgres -d hizlifatura -v ON_ERROR_STOP=1 -f schema.sql
```

Boş veritabanı zaten varsa yalnızca ikinci komutu çalıştırın. Kurulum tek işlemde tamamlanır. `public` şemasında tablo varsa durur. Başarılı kurulumun sonunda `COMMIT` görünür. Uygulamayı ilk kez başlatmadan önce aşağıdaki sorgu sırasıyla 2 rol, 6 durum ve 0 kullanıcı göstermelidir.

```sql
SELECT (SELECT count(*) FROM rol) AS roller,
       (SELECT count(*) FROM fatura_durumu) AS durumlar,
       (SELECT count(*) FROM kullanici) AS kullanicilar;
```

## Yerelde çalıştırma

Aynı Neon bulut veritabanına iki bilgisayardan bağlanmak için [Neon kurulum ve taşıma adımlarını](docs/NEON_KURULUM.md) izleyin. Bulut bağlantısında yerel PostgreSQL sunucusu gerekmez.

1. Node.js 24 kurun ve yukarıdaki adımlarla hazırlanan veritabanını veya mevcut Neon veritabanını kullanın.
2. Proje klasöründe bağımlılıkları yükleyin:

   ```bash
   npm ci
   ```

3. `.env.example` dosyasını `.env` adıyla kopyalayın. `DATABASE_URL` değerini şemayı kurduğunuz veritabanına yönlendirin. Yerel örnekte adres `127.0.0.1:5432`, veritabanı adı `hizlifatura` olur. Boş kurulumda `APP_BOOTSTRAP_PASSWORD` için yalnızca boşluklardan oluşmayan 8–1024 karakterlik bir parola belirleyin. `.env` depoya eklenmez.
4. Uygulamayı başlatın:

   ```bash
   npm start
   ```

5. Tarayıcıdan `http://127.0.0.1:8787` adresini açın.

Windows'ta kurulumdan sonra [HizliFatura.bat](HizliFatura.bat) dosyasına çift tıklayarak da uygulamayı başlatabilirsiniz.

### Windows teslim paketini çalıştırma

1. ZIP dosyasının tamamını yazma izniniz olan bir klasöre çıkarın. Paket uygulama bağımlılıklarını içerir. Node.js 24 ve erişilebilir bir PostgreSQL veritabanı ayrıca gerekir.
2. Yeni veritabanı kullanıyorsanız [şemayı kurun](#boş-veritabanını-hazırlama). Mevcut proje veritabanında bu adımı atlayın.
3. Klasördeki `.env.example` dosyasını `.env` adıyla kopyalayın. `DATABASE_URL` ve `APP_BOOTSTRAP_PASSWORD` değerlerini yerel kurulumdaki gibi ayarlayın. Deneme için `GIB_PORTAL_ENV=TEST` ve `GIB_ENABLE_PRODUCTION=false` ayarlarını koruyun.
4. Varsayılan adres ve port ile `HizliFatura.bat` dosyasını çalıştırın. Farklı port kullanıyorsanız `npm start` komutunu kullanıp terminalde gösterilen adresi açın.
5. [Bağlantı kontrolünde](http://127.0.0.1:8787/api/health) `{"ok":true,"database":"postgresql"}` yanıtını bekleyin. Başlatıcı hata verirse `data/startup-error.log` dosyasını inceleyin.

### İlk giriş

`kullanici` tablosu boşsa ilk açılışta tek bir sistem yöneticisi oluşturulur. E-posta adresi `APP_BOOTSTRAP_ADMIN_EMAIL`, ilk parola `APP_BOOTSTRAP_PASSWORD` değerinden alınır. Yerel kurulumda varsayılan adres `bilge@hizlifatura.local` olur. Giriş httpOnly çerezle sunucuda doğrulanır. Sistem yöneticisi kullanıcı hesaplarını, destek ve kontör taleplerini, başvuruları yönetir ve sistem durumunu izler. Davetle veya yönetici panelinden açılan normal kullanıcılar bağlı oldukları firmalarda fatura işlemlerini yürütür.

Önceki sürümden birden fazla yönetici kaldıysa `APP_BOOTSTRAP_ADMIN_EMAIL` ayarına yönetici olarak kalacak mevcut hesabın adresini yazın. Uygulama açılışta diğer yönetici hesaplarını normal kullanıcıya dönüştürür. Firma bağlantıları ve kayıtlar hesaplarında kalır.

## API

Yerel adres `http://127.0.0.1:8787`. Yanıtlar JSON biçimindedir. Yazma isteklerinde `X-HF-Request: 1`, JSON gövdesi gönderirken ayrıca `Content-Type: application/json` kullanın. Girişte sunucu `hf_session` çerezini ayarlar. Aynı kaynaktan yapılan sonraki isteklerde tarayıcı çerezi otomatik gönderir.

Tablolarda `:id` ilgili kaydın numarasını gösterir. Oturum kapatırken oturum listesindeki kimliği kullanın. Aksi belirtilmedikçe başarılı yanıt kodu `200` olur.

Normal kullanıcılar **Hesabım → Destek Taleplerim** bölümünde talep açabilir ve yönetici yanıtlarını okuyabilir. **Yönetim Paneli → Genel Bakış** bekleyen destek, kontör ve pilot başvurularına erişim sağlar.

### Giriş ve başvuru

| Yöntem | Adres | İşlem |
|---|---|---|
| GET | `/api/health` | Veritabanı bağlantısını kontrol eder. Bağlantı yoksa 503 döner. |
| GET | `/api/oturum` | Kullanıcıyı döndürür. Oturum yoksa `{"user":null}` döner. |
| POST | `/api/oturum` | `email`, `password` ve isteğe bağlı `remember` ile giriş yapar. |
| DELETE | `/api/oturum` | Geçerli oturumu kapatır. |
| POST | `/api/oturum/sifre-unuttum` | `email` ile parola sıfırlama isteği alır. |
| POST | `/api/oturum/sifre-sifirla` | `token` ve `newPassword` ile parolayı yeniler. |
| POST | `/api/pilot-basvurular` | `name`, `firm` ve `email` ile başvuru alır (202). |
| POST | `/api/davetler/kontrol` | Davet bağlantısındaki `token` değerini kontrol eder. |
| POST | `/api/davetler/kabul` | `token` ve `password` ile hesabı açar (201). |

### Firma, fatura ve istatistik

Bu bölüm ve sonraki bölümler için giriş gerekir. Kullanıcı yalnızca erişebildiği firmalarla işlem yapabilir.

| Yöntem | Adres | İşlem |
|---|---|---|
| GET, POST | `/api/firmalar` | Firmaları listeler veya firma oluşturur (201). |
| PUT, DELETE | `/api/firmalar/:id` | Firmayı günceller veya siler. Bağlı fatura varsa silme 409 döner. |
| PUT | `/api/firmalar/:id/alanlar` | Firmanın fatura alanlarını `fields` ile günceller. |
| GET | `/api/faturalar` | `q`, `firmaId`, `baslangic`, `bitis` ve `durum` filtreleriyle listeler. |
| POST | `/api/faturalar` | `invoices` dizisiyle 1–100 taslak kaydeder (201). |
| GET, PUT, DELETE | `/api/faturalar/:id` | Tek faturayı getirir, günceller veya siler. |
| GET | `/api/faturalar/ozet` | `tarih` günündeki kayıt sayısını ve genel hazır, uyarılı kayıt sayılarını döndürür. |
| GET | `/api/faturalar/toplu-kontrol` | Toplu girişte tekrar kontrolü için kayıt bilgilerini getirir. |
| GET | `/api/istatistik` | Tarih aralığı, `firmaId` ve `durum` ile raporlar. `gorunum=firma` firma bazında özet verir. |
| GET | `/api/gib/status` | GİB ortamını ve bağlantı durumunu gösterir. |
| POST | `/api/gib/drafts` | Seçilen faturalar için Portal taslağı oluşturmayı dener. |
| POST | `/api/gib/issuance-check` | Canlı Portal üzerinde belge onayını kontrol eder. |

Her iki GİB işleminde de `firmKey`, `userCode`, `password` ve `invoiceIds` gönderilir. HTTP 200 alınsa bile her faturanın sonucunu `results` dizisindeki `ok` alanından kontrol edin.

### Hesap ve yönetim

| Yöntem | Adres | İşlem |
|---|---|---|
| PATCH | `/api/hesap` | `adSoyad` ile görünen adı değiştirir. |
| PUT | `/api/hesap` | `currentPassword` ve `newPassword` ile parolayı değiştirir ve oturumları kapatır. |
| POST | `/api/hesap/baslangic-turu` | Tanıtım turunu tamamlandı olarak işaretler. |
| GET, DELETE | `/api/hesap/oturumlar` | Aktif oturumları listeler veya mevcut oturum dışındakileri kapatır. |
| DELETE | `/api/hesap/oturumlar/:id` | Seçilen oturumu kapatır. |
| GET | `/api/islem-kayitlari` | Kullanıcının son 20 işlemini getirir. |
| GET | `/api/bildirimler` | Bildirimleri listeler. |
| PATCH | `/api/bildirimler/:id/okundu` | Tek bildirimi okundu olarak işaretler. |
| POST | `/api/bildirimler/okundu` | Tüm bildirimleri okundu olarak işaretler. |
| GET | `/api/kontor` | Bakiyeyi gösterir. Ayrıntılar için `detay=1` kullanılır. |
| GET | `/api/kontor/gecmis` | Yönetici kontör yükleme, kullanım ve reddedilen talepleri listeler. `kullaniciId`, `tur`, `baslangic`, `bitis`, `limit` ve `onceki` parametreleri kullanılabilir. `tur=paket` sonuçlanmış paket taleplerini getirir. |
| POST | `/api/kontor/talepler` | `packageCode` ile paket talebi açar (201). |
| POST | `/api/kontor/talepler/:id/karar` | Sistem yöneticisi `decision` alanında `onay` veya `red` gönderir. |
| GET, POST | `/api/yedek` | Son yedek bilgisini getirir. Sistem yöneticisi POST ile yedek alır. |
| GET, POST | `/api/kullanicilar` | Sistem yöneticisi kullanıcıları listeler veya `name` ve `email` ile hesap açar (201). |
| POST | `/api/kullanicilar/sifre-sifirlama` | Sistem yöneticisi `email` ve kendi `currentPassword` değeriyle bağlantı oluşturur (201). |
| GET | `/api/yonetim/basvurular` | Sistem yöneticisi başvuruları listeler. Önceki kayıtlar için `onceki` kullanılır. |
| POST, DELETE | `/api/yonetim/basvurular/:id/davet` | Sistem yöneticisi davet oluşturur (201) veya iptal eder. |

### Örnek istek ve yanıtlar

Giriş yaptıktan sonra uygulama sayfasında tarayıcı konsolundan tarih aralığına göre faturaları sorgulayabilirsiniz.

```js
const yanit = await fetch("/api/faturalar?baslangic=2026-03-01&bitis=2026-03-31");
console.log(yanit.status, await yanit.json());
```

Eşleşme yoksa `200` ile `{"invoices":[]}` döner. Başlangıç bitişten sonraysa `400` ile `{"error":"Başlangıç tarihi bitiş tarihinden sonra olamaz."}` döner.

| Kod | Anlamı |
|---|---|
| 200, 201, 202 | İşlem tamamlandı, kayıt oluşturuldu veya başvuru alındı. |
| 400, 413, 415 | Geçersiz veri, fazla büyük gövde veya desteklenmeyen içerik türü. |
| 401 | Giriş gerekli veya giriş bilgileri geçersiz. |
| 402 | Canlı GİB gönderimi için yeterli kontör yok. |
| 403 | Kullanıcının yetkisi yok veya istek kaynağı reddedildi. |
| 404, 405 | Adres veya kayıt bulunamadı. Yöntem desteklenmiyorsa 405 ve izin verilen yöntemleri içeren `Allow` başlığı döner. |
| 409, 422, 429 | Kayıtla çakışma, işlenemeyen veri veya çok fazla istek. |
| 500, 502, 503, 504 | Uygulama hatası, dış hizmet bağlantı sorunu, hizmetin kapalı olması veya zaman aşımı. |

## Güvenlik

Uygulama parolalarını düz metin olarak saklamaz. Her parola için 16 baytlık rastgele bir değer (salt) ve scrypt ile 64 baytlık özet üretir. Yeni `scrypt-v2` biçiminde [OWASP'ın scrypt seçeneklerinden](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt) `N=16384, r=8, p=5` kullanılır. Eski `scrypt` kayıtları başarılı girişte otomatik güncellenir. Kullanıcının parolasını değiştirmesi gerekmez.

**Sürüm geçişi** — Aynı veritabanına bağlanan tüm uygulama örneklerini birlikte güncelleyin. Önceki sürüm yeni özetleri doğrulayamaz.

Hesabım → Aktif oturumlar bölümünde kendi oturumlarınız listelenir. Her oturum tek tek veya mevcut oturum korunarak diğerleri topluca kapatılabilir; kapatılan oturum sonraki API isteğinde giriş ister. Liste bölüme girildiğinde veya Yenile ile güncellenir; süresi dolan oturumlar gösterilmez. Oturum yönetimi kimlikleri giriş çerezindeki gizli jetondan bağımsızdır ve giriş yapmak için kullanılamaz. Oturumlar sunucu belleğinde tutulur ve uygulama yeniden başladığında kapanır. Tarayıcı/sistem bilgisi tarayıcının bildirdiği bilgiden türetilir; bağlantı adresi sunucunun doğrudan gördüğü adrestir (ters vekil varsa vekilin adresi olabilir).

- **Şifremi unuttum** için `npm install` çalıştırın. Sunucunun `.env` dosyasında `SMTP_HOST`, `SMTP_PORT` (587 STARTTLS veya 465 TLS), `SMTP_USER`, `SMTP_PASS` ve `SMTP_FROM` (gönderen e-posta adresi) alanlarını posta sağlayıcınızın bilgileriyle doldurun. Gerekiyorsa uygulama parolası kullanın. Sunucuyu yeniden başlatın.
- Yayında `APP_ORIGIN` değerini uygulamanın HTTPS adresi olarak ayarlayın (örneğin `https://fatura.example.com`). Yerelde boş bırakırsanız bağlantı yalnızca sunucunun çalıştığı bilgisayarda açılır. SMTP ayarları eksikse veya adres `.local` ile bitiyorsa kayıtlı hesaplar için sistem yöneticisine uygulama içi bildirim gider. Gönderim hataları sunucu konsoluna yazılır.
- Yönetici, **Kullanıcı Yönetimi → Kullanıcı parolasını sıfırla** bölümünden kendi parolasını doğrulayarak tek kullanımlık bağlantı oluşturur. Bağlantıyı hesap sahibiyle paylaşır.
- Sıfırlama bağlantıları 30 dakika geçerlidir; yalnızca özeti saklanır ve aynı bağlantı eşzamanlı isteklerde de bir kez kullanılabilir. Önceki sürümün bağlantıları kabul edilmez.
- Parola değişikliği ve sıfırlama tüm mevcut kullanıcı oturumlarını kapatır. Parola değişikliği bekleyen sıfırlama bağlantısını da iptal eder. Oturumlar 30 dakika işlem yapılmadığında sona erer.
- Girişte hesap ve bağlantı adresi bazında deneme sınırı uygulanır. Yazma isteklerinde `X-HF-Request: 1` başlığı, izin verilen kaynak ve JSON gövde doğrulaması uygulanır. İç sunucu hataları istemciye açıklanmaz.
- Yerelde `127.0.0.1` ve `localhost` kabul edilir. HTTPS üzerinden yayımlamada `APP_ORIGIN` değerini son, herkese açık adres olarak tanımlayın. Uygulama API isteklerinde bu adresi doğrular ve oturum çerezine `Secure` ekler. Yönlendirilmiş başlıklar güvenilir kaynak sayılmaz.
- CSV dışa aktarmada formül başlangıçları etkisizleştirilir. GİB Portal işlemleri, işlem sırasında girilen firma hesabıyla yapılır.

## Kontroller

Manuel fatura formundaki firma bilgileri salt okunurdur; kalıcı firma değişiklikleri Firmalar ekranında yapılır. Alan uyarıları formda gösterilir; kontrol bekleyen taslakların kaydı açık kullanıcı onayı gerektirir. Kaydetme boyunca form kilitlenir ve sonuç mesajı Faturalar ekranında gösterilir. Firmalar ekranında otomatik kaydetme durumu ve hata sonrası tekrar deneme, istatistiklerde yüklenme/hata durumları bulunur. Genel bildirimler kullanıcı kapatana kadar görünür kalır.

## Testler

Yerel kurulumu tamamladıktan sonra proje klasöründe aşağıdaki komutları çalıştırın.

| Komut | Kapsam |
|---|---|
| `npm run check` | [package.json](package.json) içinde listelenen JavaScript dosyalarının sözdizimini denetler. |
| `npm test` | [Otomatik testleri](tests/) çalıştırır. API testlerinde veritabanı yanıtları taklit edilir. |
| `npm run test:crud` | [Firma ve fatura senaryolarını](scripts/crud-smoke.mjs) PostgreSQL üzerinde çalıştırır. |

CRUD testi için `DATABASE_URL` ile bağlanılan veritabanında [şema](schema.sql) kurulu olmalıdır. Test, kayıtları bağlantı kapanınca silinen geçici tablolara yazar. GİB Portalına istek göndermez. Geçici tablolar yabancı anahtarları kopyalamadığı için ilişkili kayıtların otomatik silinmesi bu testin kapsamı dışındadır.

Sonuçları ve bekleyen tarayıcı kontrollerini [test planında](docs/TEST_PLANI.md) bulabilirsiniz.

## Pilot sitesini yayımlama

- Node.js 24 ile `npm ci` ve `npm start` çalıştırın. Yayın için ayrı PostgreSQL ortamını temel şemayla kurun. Yayın ortamının `DATABASE_URL` değerini yalnız hosting panelinde saklayın.
- Hosting üzerinde `NODE_ENV=production` ve HTTPS ile başlayan `APP_ORIGIN` ayarlayın. Yönetilen Node.js hizmeti kendi portunu veriyorsa `APP_HOST=0.0.0.0` kullanın. Aynı makinede ters vekil varsa varsayılan yerel adres kullanılabilir. HTTP’yi HTTPS’ye hosting veya ters vekil üzerinden yönlendirin. Sağlık kontrolü adresi `/api/health`. Bu adres PostgreSQL bağlantısını da kontrol eder.
- Boş kullanıcı tablosunda ilk yönetici için `APP_BOOTSTRAP_ADMIN_EMAIL` ve benzersiz güçlü bir `APP_BOOTSTRAP_PASSWORD` ayarlayın. Pilot sırasında GİB bağlantısını ayrı test hesabıyla doğrulayana kadar üretim GİB ayarını kapalı tutun.
- Veri sorumlusunun onayladığı unvanı, iletişim e-postasını, yazılı başvuru adresini, gerçek işleme şartlarını ve aktarım ayrıntılarını `.env.example` dosyasındaki `SITE_*` değişkenlerine girin. `SITE_DATA_RECIPIENTS` alanında barındırma ve veritabanı gibi kullanılan dış hizmetlerin alıcı gruplarını, amaçlarını ve varsa yurt dışı aktarımını açıklayın. Üretimde eksik bilgilerle başvuru alınmaz. [KVKK aydınlatma yükümlülüğü](https://www.kvkk.gov.tr/Icerik/2033/Aydinlatma-Yukumlulugu-)
- HTTPS ve işletme bilgileri hazır olduğunda `/robots.txt`, `/sitemap.xml` ve canonical URL’leri kontrol edin. `GOOGLE_SITE_VERIFICATION` ile isteğe bağlı Search Console HTML etiketi eklenebilir. Search Console’dan alan adını doğrulayıp site haritasını gönderin. Google Ads’in hedef URL’si olarak herkese açık tanıtım sayfasının son adresini kullanın. [Google Search site haritası yönergesi](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) · [Google Ads hedef sayfa kuralları](https://support.google.com/adspolicy/answer/6368661)
- Pilot başvuruları sistem yöneticisinin paneline kaydedilir. Yönetici davet oluşturabilir veya **Kullanıcı Yönetimi → Yeni kullanıcı hesabı aç** bölümünden normal kullanıcı hesabı açabilir. Oluşturulan parola belirleme bağlantısı 48 saat geçerlidir ve kullanıcıyla elle paylaşılır.
- Pilot başvurusu, kullanıcı hesabı açma, ilk oturum ve firma ayrımını yayın adresinde test hesaplarıyla deneyin. Oturumlar bellekte kaldığı için sunucu yeniden başlatıldığında kullanıcıların tekrar giriş yapması gerekir.

## Dosya yapısı

| Klasör | İçerik |
| --- | --- |
| [pages/](pages/) | Uygulama ekranları, tanıtım sayfası ve yasal sayfa şablonları |
| [public/](public/) | Tarayıcıda çalışan [JavaScript](public/js/), [CSS](public/css/) ve [görseller](public/images/) |
| [server/](server/) | [API](server/api.mjs), [oturumlar](server/accounts.mjs), [firma ve fatura işlemleri](server/records.mjs) ve [GİB bağlantısı](server/gib-api.mjs) |
| [scripts/](scripts/) | Veritabanı kontrolü ve taşıma araçları |
| [tests/](tests/) | Otomatik testler |
| [docs/](docs/) | [Neon kurulum rehberi](docs/NEON_KURULUM.md) ve [test planı](docs/TEST_PLANI.md) |

Kökteki [server.mjs](server.mjs) uygulamayı başlatır. Örneğin [pages/home.html](pages/home.html) tarayıcıda `/home.html` adresinden açılır.

Depo özeldir. Ekip arkadaşları **Settings → Collaborators → Add people** bölümünden GitHub kullanıcı adlarıyla eklenebilir.

# HızlıFatura — Test sonuçları ve bekleyen kontroller

İlk kayıt 26 Kasım 2026 · Son güncelleme 14 Aralık 2026

Otomatik testlerin sonuçları aşağıda yer alıyor. Açık kutular henüz tamamlanmamış kontrolleri gösteriyor.

## Mevcut durum

- 14 Aralık 2026 tarihinde Windows ve Node.js 24.18.0 ortamında `node --test` ile 136 test geçti. `npm run check` hata vermedi.
- Otomatik API testlerinde veritabanı yanıtları taklit ediliyor. 14 Aralık'ta yapılandırılmış PostgreSQL bağlantısı basit sorguya yanıt verdi ancak CRUD testi 120 saniyede tamamlanamadı. Süre aşımının nedeni belirlenmedi.
- `schema.sql` ile hazırlanan geçici yerel PostgreSQL 18 ortamında `node scripts/crud-smoke.mjs` ile 19 senaryo geçti. Kalıcı test verisi bırakılmadı. Geçici tablolar yabancı anahtarları kapsamıyor.
- Aynı yerel ortamda `node scripts/database-smoke.mjs` uygulama açılışını, sayfa yanıtlarını, oturumlu okumaları, yazma izinlerini, firma ayrımını, kontör ve pilot davet akışlarını doğruladı. Sürücü aynı bağlantıda eşzamanlı sorgular için pg 9 uyumluluk uyarısı verdi. Sayfa yanıtları tarayıcıdaki görsel davranışı doğrulamıyor.
- `npm audit --omit=dev` paket sunucusuna erişemedi; bağımlılık taraması sonuçlanmadı.
- E-posta entegrasyonu sonraya bırakıldı.

### 51–55. ölçütler için test sonuçları

| Ölçüt | Beklenen davranış ve sonuç | İlgili dosyalar |
|---|---|---|
| 51. Temel işlemler | Manuel formda çift tıklama tek istek oluşturdu. Toplu kayıtta sıra değişse de aynı taslağın istek anahtarı korundu. | [Manuel kayıt](../tests/invoice-submission.test.mjs), [tablo aktarımı](../tests/sheet-mapper.test.mjs) |
| 52. Form hataları | Geçersiz e-posta, VKN ve takvim tarihleri reddedildi. Hatalı tutar pozitif bir tutara dönüştürülmedi. | [Hesap](../tests/account-validation.test.mjs), [fatura](../tests/invoice-backend.test.mjs), [toplu giriş](../tests/bulk-review.test.mjs) |
| 53. API | Desteklenmeyen yöntemler 405 ve izin verilen yöntemlerle yanıtlandı. Yanlış türdeki giriş bilgileri 400 döndürdü ve oturum açılmadı. | [HTTP istekleri](../tests/api-security.test.mjs) |
| 54. Hata yönetimi | Firma veya fatura isteği kesildiğinde veri yükleme başarısız oldu. Eksik geçmiş reddedildi. Yeniden denemede geçerli kayıtlar ve gerçek boş liste kabul edildi. | [Toplu giriş](../tests/bulk-review.test.mjs), [sunucu yanıtları](../tests/client-response.test.mjs) |
| 55. Sonuç kaydı | Çalıştırma ortamı, komutlar, sonuçlar ve bekleyen canlı kontroller bu belgede toplandı. | [Test komutları](../README.md#testler) |

### 42–45. ölçütler için güvenlik kontrolleri

| Kontrol | Doğrulanan davranış | Test dosyası |
|---|---|---|
| 42. Veri doğrulama | Sunucu yanlış türde giriş bilgilerini ve geçersiz firma alanlarını reddediyor. VKN, baştaki sıfırları koruyan 10 rakamlık metin olarak gönderiliyor. | `api-security.test.mjs`, `invoice-backend.test.mjs` |
| 43. SQL sorguları | Firma ve fatura aramasında kesme işareti içeren örnek ad ayrı sorgu parametresi olarak iletiliyor. | `invoice-backend.test.mjs` |
| 44. Kimlik doğrulama | Boşta kalan oturumlar sona eriyor. Parola değişince mevcut oturumlar kapanıyor. Kullanıcı yalnızca kendi oturumlarını yönetebiliyor. | `accounts-security.test.mjs`, `api-security.test.mjs` |
| 45. Temel web güvenliği | İstek kaynağı, deneme sınırları, tarayıcı güvenlik başlıkları, HTML metin kodlama ve hata ayrıntılarının gizlenmesi denetleniyor. | `security.test.mjs` |

Bu kontroller belirli uygulama davranışlarını kapsıyor. Tüm sorguların, ekranların ve dağıtım ayarlarının bağımsız güvenlik denetimi yapılmadı.

## 1. PostgreSQL bağlantısı ve uygulamanın açılması

- [x] 14 Aralık 2026 tarihinde geçici yerel PostgreSQL 18 ile uygulama bağlantısı ve sağlık kontrolü doğrulandı.
- [ ] Uygulama mevcut veritabanıyla başlatılsın; gerekli şema güncellemeleri hata vermeden tamamlansın.
- [ ] Mevcut kullanıcıyla giriş yapılıp firma ve fatura listelerinin yüklendiği doğrulansın.

## 2. Giriş, parola ve oturum yönetiminin canlı testi

İki farklı hesap ve birbirinden bağımsız iki tarayıcı profili/oturumu kullanılsın. Aynı tarayıcıdaki normal sekmeler çerezi paylaşır.

- [ ] Doğru ve yanlış parola, giriş deneme sınırı ve çıkış işlemi denensin.
- [ ] Giriş ekranında sıfırlama formu bulunmasın. Kullanıcı, Hesabım → Güvenlik üzerinden doğru mevcut parolayla değişiklik yapabilsin.
- [ ] Yalnızca yönetici, kendi parolasını doğrulayarak seçili normal kullanıcının parolasını değiştirebilsin. Diğer hesaplar etkilenmesin.
- [ ] Yeni hesap bağlantısı 48 saat içinde yalnızca bir kez kullanılabilsin. Yönetici parolayı değiştirince eski bağlantı çalışmasın.
- [ ] Parola değişince ilgili tüm oturumlar kapansın, yalnız yeni parola ile giriş yapılabilsin.
- [ ] Yönetici kendi hesabını silemesin. Silme iptal edildiğinde veya onay verilmediğinde hesap etkilenmesin.
- [ ] Silinen kullanıcı listeden kalksın, oturumları kapansın ve giriş yapamasın. Faturalar ve kontör geçmişi korunsun.
- [ ] Hesabım → Aktif oturumlar ekranında tarayıcı/sistem, bağlantı adresi, giriş ve son etkinlik zamanı ile “Bu oturum” etiketi kontrol edilsin.
- [ ] Oturum listesi yalnızca giriş yapan kullanıcının oturumlarını göstersin; Yenile güncel listeyi getirsin.
- [ ] Tek bir başka oturum kapatılsın; kapatılan oturumun sonraki isteği giriş istesin, mevcut oturum açık kalsın.
- [ ] “Diğer tüm oturumları kapat” mevcut oturumu ve başka kullanıcıların oturumlarını korusun.
- [ ] Mevcut oturum kapatılınca çerez temizlensin ve giriş ekranına dönülsün.
- [ ] Kapatma onayı iptal edildiğinde işlem yapılmasın; istek hatalarında anlaşılır mesaj gösterilsin.
- [ ] 30 dakika işlem yapılmayan oturum kapansın ve aktif oturum listesinden çıkarılsın.
- [ ] Sunucu yeniden başlatılınca bellekte tutulan oturumların kapandığı doğrulansın.
- [ ] Hesabım ekranı masaüstü ve dar mobil görünümde kontrol edilsin.

## 3. Firma bazlı erişim ve rol kontrolleri

- [x] İki ayrı hesapla firma ve fatura listeleri, arama, özet ve istatistik kapsamı doğrulandı. `node scripts/database-smoke.mjs` PostgreSQL geçici tablolarıyla çalışır.
- [x] Başka hesaba ait firma ve fatura kimlikleriyle görüntüleme, düzenleme, silme ve toplu kayıt talepleri engellendi. GİB aktarımı ve onay sorgusunun yabancı kayıtlarda Portal bağlantısı açmadığı `tests/gib-api.test.mjs` ile doğrulandı.
- [x] 14 Aralık 2026 tarihinde desteklenmeyen rollerin giriş yapamadığı ve eski oturumlarının kabul edilmediği otomatik testlerle doğrulandı. Uygulamada sistem yöneticisi ve firma yöneticisi rolleri kullanılıyor.
- [x] 14 Aralık 2026 tarihinde firma yöneticisinin kullanıcı listesini ve pilot başvurularını okuma istekleri yerel API testlerinde 403 ile reddedildi.

## 4. Bağımlılık taraması

- [ ] Paket sunucusuna erişim sağlandığında `npm audit --omit=dev` çalıştırılsın.
- [ ] Bulgular varsa uygulamaya etkileri değerlendirilip uygun sürüm/düzeltme seçilsin.
- [ ] Bağımlılık değişikliği yapılırsa `npm run check` ve `npm test` yeniden çalıştırılsın.

## 5. Bekleyen ekran kontrolleri

Toplu fatura geliştirmesi için ek canlı kontroller:

- [ ] Firma veya fatura listesi yüklenemediğinde ham metin ve tablo ekranlarında çözümleme kapalı kalmalı. Bağlantı geri geldiğinde “Tekrar dene” ile listeler yüklenmeli ve girilen veriler korunmalı.

- [ ] Ham metin ve tablodan kopyala-yapıştır akışlarında satır numarası, tarih, firma seçimi ve görünür uyarılar kontrol edilsin.
- [ ] Hazır / Kontrol / Mükerrer filtreleri ve seçim sayaçları denensin.
- [ ] Düzelt penceresinde tarih, ad/unvan, alıcı türü, TC/VKN, tutar ve firmaya özgü alanlar düzenlensin; Vazgeç değişiklikleri uygulamasın.
- [ ] Düzeltme sonrası uyarılar ve mükerrer kontrolü yeniden hesaplansın; hatalı telefon ve tutar girişleri sessizce kaybolmasın.
- [ ] Hazırları seç en fazla ilk 100 hazır kaydı seçsin; kalan kayıtlar sonraki aktarım için korunsun.
- [ ] Kayıt başarısız olduğunda önizleme verileri korunup tekrar denenebilsin.
- [ ] Örnek verilerle tarayıcı önizlemesi yeniden denensin. Bu oturumda tarayıcı yerel önizleme sunucusuna erişemedi; görsel kontrol tamamlanmadı.

Kullanılabilirlik düzeltmeleri için ek canlı kontroller:

- [ ] Mobilde Toplu Fatura başlık butonlarının alt satıra geçtiği ve kırpılmadığı doğrulansın.
- [ ] Bildirimler Kapat'a basılana kadar görünür kalsın; kaydetme sonrası başarı mesajı Faturalar ekranında görülsün.
- [ ] İstatistikler yüklenirken eski grafik gizlensin; hata sonrası Tekrar dene çalışsın. Filtre hızlı değiştirildiğinde eski istek yeni sonucu ezmesin.
- [ ] Firmalarda Kaydediliyor / Kaydedildi / Kaydedilemedi göstergeleri ve Tekrar dene kontrol edilsin. İlk kayıt sırasında düzenlemeye devam edildiğinde ikinci bir firma oluşmasın.
- [ ] Manuel fatura formundaki firma bilgileri salt okunur olsun; Firma bilgilerini düzenle ilgili firma kaydını açsın.
- [ ] Manuel formdaki uyarılar alan altında ve özet listesinde görülsün. Eksik yapısal alanlar kaydı engellesin; kontrol bekleyen taslak kaydı için açık onay istensin.
- [ ] Manuel kaydetme sırasında tekrar tıklama engellensin. Hata sonrası alanlar korunsun, buton tekrar kullanılabilsin ve değişmeyen taslağın yeniden denemesinde aynı istek anahtarı kullanılsın.

Her tamamlanan kontrolün altına test tarihi, ortamı, beklenen/gerçekleşen sonuç ve varsa düzeltme eklenmeli. Henüz doğrulanmayan maddeler işaretlenmemeli.

## Pilot erişimi devam notu

Tanıtım sayfası ve pilot başvuru formu, Hesabım içindeki yöneticiye özel **Başvurular ve Davetler** bölümü ve **Davetle Hesap Aç** ekranı kodlandı. Davet 48 saat geçerli ve tek kullanımlık. Yönetici bağlantıyı kopyalayıp kendi e-postasından gönderir. Müşteri parolasını belirledikten sonra mevcut giriş ekranını kullanır ve ilk girişte Firmalar ekranına yönlenir.

- [x] Mevcut 87 otomatik test ve JavaScript sözdizimi kontrolleri geçti.
- [x] PostgreSQL senaryosu başvuru, davet süresi, iptal, yenileme, tek kullanım, giriş ve firma ayrımını geçici tablolarla doğruladı. Test komutu `node scripts/database-smoke.mjs`.
- [x] Tarayıcıda başvurudan ilk girişte Firmalar ekranına geçişe kadar akış denendi. Üye hesabında yönetici menüsü gizli. Kullanılmış davette hesap açma düğmesi gizli. Yönetici listeyi yenilediğinde kullanılmış bağlantı kopyalama panelinden kalkıyor.
- [x] Yerel sunucu `http://127.0.0.1:8787/` adresinde güncel sürümle açıldı. Tanıtım, başvuru, yönetici ve davet ekranları masaüstü ve 390 piksel genişlikte geçici hesaplarla kontrol edildi.

Kontroller 30 Kasım 2026 tarihinde yerel ortamda yapıldı. Test verileri geçici tablolarda işlendi. İnternet yayını ve e-posta gönderimi sonraki aşamaya bırakıldı.

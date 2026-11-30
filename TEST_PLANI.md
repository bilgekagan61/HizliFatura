# HızlıFatura — Ertelenen testler ve kontroller

Kayıt tarihi: 26 Kasım 2026

Bu kontroller geliştirmeye devam etmek için ertelendi. Tamamlandıklarında sonuç, tarih ve varsa düzeltme notuyla işaretlenecek.

## Mevcut durum

- Son çalıştırmada 62 otomatik test ve `npm run check` geçti. Testler güvenlik, oturum yönetimi, toplu fatura düzeltme, otomatik firma kaydı, manuel fatura gönderimi ve mesaj davranışlarını kapsıyor.
- Otomatik API testlerinde veritabanı yanıtları taklit ediliyor; bu sonuç gerçek PostgreSQL ve tarayıcı testlerinin yerine geçmez.
- PostgreSQL bağlantısı önceki denemede yanıt vermedi. Canlı veritabanı ve ekran testleri bekliyor.
- `npm audit --omit=dev` paket sunucusuna erişemedi; bağımlılık taraması sonuçlanmadı.
- E-posta entegrasyonu sonraya bırakıldı.

## 1. PostgreSQL bağlantısı ve uygulamanın açılması

- [ ] PostgreSQL hizmeti ve uygulamanın bağlantısı doğrulansın; gizli bağlantı bilgileri sonuç notlarına yazılmasın.
- [ ] Uygulama mevcut veritabanıyla başlatılsın; gerekli şema güncellemeleri hata vermeden tamamlansın.
- [ ] Mevcut kullanıcıyla giriş yapılıp firma ve fatura listelerinin yüklendiği doğrulansın.

## 2. Giriş, parola ve oturum yönetiminin canlı testi

İki farklı hesap ve birbirinden bağımsız iki tarayıcı profili/oturumu kullanılsın. Aynı tarayıcıdaki normal sekmeler çerezi paylaşır.

- [ ] Doğru ve yanlış parola, giriş deneme sınırı ve çıkış işlemi denensin.
- [ ] Şifremi unuttum yanıtının hesap varlığını veya sıfırlama bağlantısını açıklamadığı doğrulansın.
- [ ] Yalnızca sistem yöneticisinin, kendi mevcut parolasını doğrulayarak sıfırlama bağlantısı oluşturabildiği denensin.
- [ ] Sıfırlama bağlantısı gerçek veritabanıyla kullanılabilsin; tekrar kullanım, süresi dolmuş bağlantı ve yeni bağlantı oluşturulduktan sonra eski bağlantı reddedilsin.
- [ ] Aynı sıfırlama bağlantısının eşzamanlı kullanımında yalnızca bir isteğin başarılı olduğu gerçek PostgreSQL ile doğrulansın.
- [ ] Parola değişikliği ve sıfırlama tüm eski oturumları kapatsın; yeni parolayla giriş yapılabilsin.
- [ ] Parola değişikliği bekleyen sıfırlama bağlantısını geçersiz kılsın.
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
- [ ] Görüntüleme rolü fatura/firma verilerini değiştiremesin; kendi oturumlarını yönetebilsin.
- [ ] Yöneticiye özel işlemler diğer rollerden gelen doğrudan API istekleriyle denenerek doğrulansın.

## 4. Bağımlılık taraması

- [ ] Paket sunucusuna erişim sağlandığında `npm audit --omit=dev` çalıştırılsın.
- [ ] Bulgular varsa uygulamaya etkileri değerlendirilip uygun sürüm/düzeltme seçilsin.
- [ ] Bağımlılık değişikliği yapılırsa `npm run check` ve `npm test` yeniden çalıştırılsın.

## Sonuç kaydı

Toplu fatura geliştirmesi için ek canlı kontroller:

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

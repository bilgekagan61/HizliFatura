# Aynı Neon veritabanını başka bilgisayarda kullanma

## Tamamlanan taşıma — 28 Kasım 2026

Yerel PostgreSQL 18.4 veritabanındaki 14 tablo ve 75 kayıt Neon PostgreSQL 18.7'ye aktarıldı. Tüm tablo içeriklerinin SHA-256 özetleri ve sıra değerleri karşılaştırıldı; eşleşme doğrulandı. `.env` Neon bağlantısına geçirildi; yerel veritabanı korundu.

Son yerel yedek: `backups/pre-neon-2026-11-28T12-27-30-348Z.dump`. Aktarım doğrulama kaydı aynı ada eklenen `.verified.json` dosyasındadır. Eski bağlantı `backups/before-neon-switch.env` içinde tutulur. Bu dosyaların tamamı Git dışındadır.

`npm run check` ve 64 otomatik test başarılı. Neon üzerinde gerçek uygulama açılışı, sayfalar, oturumlu firma/fatura listeleme ve yazma yetkileri doğrulandı. Tarayıcıda elle parola girme ve yeni fatura oluşturma akışı bu taşıma kontrolünün kapsamında çalıştırılmadı.

## Ekip arkadaşının kurulumu

1. GitHub deposuna erişim alın. Node.js 24 LTS ve Git kurun.
2. Depoyu klonlayın ve proje klasöründe `npm ci` çalıştırın.
3. PowerShell'de `Copy-Item .env.example .env` çalıştırın. `.env` zaten varsa üzerine yazmayın.
4. Neon proje sahibinden aynı branch ve veritabanına ait bağlantı adresini bir parola yöneticisinin güvenli paylaşımıyla alın. Şifreyi GitHub, issue, PR veya sohbet içine yazmayın.
5. `.env` içindeki `DATABASE_URL` değerini bu bağlantıyla değiştirin. Connect ekranında **Connection pooling kapalı** olan adresi kullanın; böylece uygulamanın yedekleme özelliği de aynı adresle çalışır. TLS parametresini koruyun; `sslmode=verify-full` sertifika ve sunucu adını doğrular. `channel_binding=require` parametresini koruyun.
6. `GIB_PORTAL_ENV=TEST` ve `GIB_ENABLE_PRODUCTION=false` bırakın. Yerel kurulumda `APP_ORIGIN` boş kalabilir. `PORT=8787` kullanın.
7. `npm run check` ve `npm test` çalıştırın, ardından `npm start` ile başlatın. Windows'ta `HizliFatura.bat` da kullanılabilir.
8. `http://127.0.0.1:8787` adresini açın. Aktarılan mevcut uygulama hesabınızla giriş yapın. Veritabanı parolası ile uygulama giriş parolası farklıdır. Dolu veritabanında `APP_BOOTSTRAP_PASSWORD` mevcut kullanıcı şifrelerini değiştirmez; boş bırakabilirsiniz.

Normal kullanım için bilgisayarınıza PostgreSQL sunucusu kurmanız veya veri aktarmanız gerekmez. İnternet erişimi gerekir. Uygulama yerelde, veriler Neon'da çalışır. İki bilgisayardaki işlemler aynı verileri değiştirir; silme işlemleri de ortaktır. Her kullanıcı kendi uygulama hesabını kullanmalıdır. Oturumlar uygulama sürecinin belleğinde tutulduğundan her bilgisayarda ayrı giriş yapılır; sunucu yeniden başlayınca oturum kapanır.

Uygulama açılışta bazı şema güncellemeleri yaptığı için bağlantı rolünün mevcut tabloları değiştirme yetkisi gerekir. Birbirine güvenen geliştiriciler için bu kurulum uygundur; yalnız okuma yetkili rol mevcut uygulamayı başlatmak için yeterli değildir.

Uygulama içinden yedek almak isterseniz buluttaki PostgreSQL ana sürümüyle uyumlu `pg_dump` istemcisini de kurun (şu taşımanın kaynağı PostgreSQL 18). Windows'ta `C:\Program Files\PostgreSQL\18\bin` otomatik bulunur; diğer sistemlerde araç PATH üzerinde olmalıdır. Yedek, işlemi başlatan bilgisayardaki `backups/` klasörüne kaydedilir.

## İlk taşıma ve doğrulama

Bu bölüm yalnızca taşıma işlemini yapan kişi içindir. Ekip arkadaşı tekrar veri yüklememelidir.

- Taşıma süresince uygulamada veri değiştirmeyin; çalışan yerel uygulamayı kapatın.
- Yerel `.env` korunurken `node scripts/neon-migrate.mjs backup` çalıştırılır. Git dışında tutulan `backups/` içine custom-format PostgreSQL yedeği, SHA-256 özeti, tablo içerik özetleri ve eski `.env` kopyası yazılır.
- Neon'da boş bir PostgreSQL 18 veritabanı seçilir. Connect ekranının doğrudan bağlantısı, Git dışında tutulan `.env.neon` içine `NEON_DATABASE_URL=...` olarak kaydedilir. Bu dosyayı paylaşmayın.
- `node scripts/neon-migrate.mjs restore backups/<yedek-adı>.dump` çalıştırılır. Komut dolu hedefte durur; şema ve verileri tek işlemde, yerel rol sahiplikleri ve izinlerini taşımadan yükler. Tablo içerikleri ve sıra değerleri karşılaştırıldıktan sonra `.env` güncellenir. Yerel veritabanı silinmez.
- Doğrulama sonrasında uygulama tamamen kapatılıp yeniden açılır; çalışan eski süreç `.env` değişikliğini kendiliğinden almaz. Giriş, listeleme ve test kaydı oluşturma/düzenleme/silme kontrol edilir.
- `node scripts/database-smoke.mjs` gerçek uygulamayı geçici 18787 portunda açar; sayfaları, mevcut kullanıcı için oturumlu listelemeyi ve geri alınan işlem içinde yazma yetkilerini doğrular. Bu kontrol parola ile girişin veya tarayıcıda fatura oluşturma akışının yerine geçmez. 18787 portu boş olmalıdır.
- `backups/<yedek-adı>.verified.json` yalnızca aktarım karşılaştırması başarılıysa oluşur. Bu dosyanın olmaması taşımanın doğrulandığı anlamına gelmez.

Aktarım sonrası kontrol başarısızsa `.env` yerelde kalır. Hedefte tamamlanmış aktarım bulunabilir; dolu hedefe yeniden restore yapılmaz. Önce hatayı inceleyin, gerekirse yeni boş Neon veritabanına yeni yedek yükleyin.

## Yerel veritabanına dönme

Uygulamayı kapatın. `backups/before-neon-switch.env` dosyasını `.env` üzerine kopyalayın ve uygulamayı yeniden başlatın. Yerel PostgreSQL çalışıyor olmalıdır. Neon'da sonradan yapılan değişiklikler yerel veritabanına otomatik dönmez; iki veritabanı arasında sürekli eşitleme yoktur.

## Gizli dosyalar

`.env`, `.env.neon`, `backups/`, `*.dump` ve `*.backup` Git dışında tutulur. Commit öncesi `git status --short` kontrol edin; bu dosyaları `git add -f` ile eklemeyin. Şifre içermeyen `.env.example` paylaşılabilir. Yedekler kullanıcı ve test verileri içerir; onları da yalnız güvenli kanaldan paylaşın.

Neon kaynakları: [pg_dump ve pg_restore ile taşıma](https://neon.com/docs/import/migrate-from-postgres), [bağlantı ayarları](https://neon.com/docs/get-started/connect-neon).

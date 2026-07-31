# Airport Cafe — Backend

Kafe içi sipariş/envanter/personel yönetimi için headless bir REST API. Node.js + Express + Prisma + PostgreSQL ile yazıldı; hiçbir HTML üretmez, sadece JSON döner — [airport-cafe-frontend](https://github.com/10urok10/airport-cafe-frontend) dahil herhangi bir istemci (web, masaüstü, mobil) aynı şekilde kullanabilir.

## Kurulum

Bir PostgreSQL sunucusuna ihtiyaç var. Docker ile hızlıca ayağa kaldırmak için:

```bash
docker run -d --name airport-cafe-db -p 5432:5432 \
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=airport_cafe \
  -v airport-cafe-db-data:/var/lib/postgresql/data \
  postgres:16-alpine
```

Test paketi ayrı bir veritabanı kullanır (dev verinizi bozmasın diye), onu da oluşturun:

```bash
docker exec airport-cafe-db psql -U postgres -c "CREATE DATABASE airport_cafe_test;"
```

Sonra:

```bash
npm install
cp .env.example .env              # DATABASE_URL, JWT_SECRET, JWT_EXPIRES_IN, PORT
cp .env.test.example .env.test    # ayni alanlar, farkli DATABASE_URL (airport_cafe_test)
npx prisma migrate deploy         # semayi veritabanina uygular
npm run seed                      # ornek kullanicilar/urunler/malzemeler
npm run dev                       # http://localhost:3000
```

`.env.example` içindeki `JWT_SECRET` yer tutucudur — gerçek, rastgele bir değerle değiştirin (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`).

## Komutlar

```bash
npm run dev                                  # gelistirme sunucusu (nodemon, otomatik yeniden baslatma)
npm start                                    # production sunucusu
npm test                                     # pretest (test DB'ye migration uygular) + tum test paketi
npx jest tests/orders.test.js --runInBand    # tek bir test dosyasi
npx jest -t "test adi" --runInBand           # isme gore eslesen testler
npm run seed                                 # dev DB'yi ornek veriyle doldurur
npx prisma generate                          # schema.prisma degisince Prisma Client'i yeniden uretir
npx prisma migrate deploy                    # bekleyen migration'lari uygular (interaktif olmayan)
```

Migration'ların bu projede neden elle yazıldığı (`prisma migrate dev` bu ortamda çalışmıyor) ve diğer mimari kararlar için `CLAUDE.md`'ye bakın.

## API özeti

Kimlik doğrulama PIN ile yapılır (`POST /auth/login`), dönen JWT diğer tüm isteklerde `Authorization: Bearer <token>` başlığıyla gönderilir. Roller `ADMIN` ve `BARISTA`.

| Rota grubu | Açıklama | Erişim |
|---|---|---|
| `POST /auth/login` | PIN ile giriş, JWT döner | herkese açık |
| `/orders` | Sipariş oluşturma, listeleme, durum güncelleme (PENDING→PREPARING→COMPLETED veya CANCELLED) | tüm personel |
| `/products` | Ürün, reçete (BOM) ve boy varyantı yönetimi | görüntüleme tüm personel, yönetim ADMIN |
| `/ingredients` | Stok listesi ve stok düzeltmeleri (RESTOCK/WASTE/MANUAL_ADJUSTMENT) | tüm personel |
| `/users` | Kullanıcı (personel) yönetimi | sadece ADMIN |
| `/reports` | Günlük özet ve ürün kâr marjı raporları | sadece ADMIN |

Sipariş kalemleri opsiyonel olarak `variantId` (tekil boy seçimi, orn. Orta/Büyük) taşıyabilir — bu durumda ürünün kendi fiyatı/reçetesi yerine varyantınki kullanılır. Ekstralar (Ekstra Shot, Yulaf Sütü vb.) ayrı bir mekanizma değil, sadece "Ekstralar" kategorisindeki sıradan ürünlerdir; aynı siparişte ayrı bir kalem olarak eklenirler. Detaylar için `CLAUDE.md`.

## Notlar

- Para/miktar alanlarının tümü Prisma `Decimal` — kayan noktalı yuvarlama hatalarından kaçınmak için asla JS `number` olarak işlenmez.
- Stok düşümü tek bir atomik SQL güncellemesiyle yapılır (`utils/stockAdjust.js`) — eşzamanlı isteklerde stok asla eksiye düşmez.
- Güvenlik sertleştirmesi (login rate limiting, CORS kısıtlaması) bilinçli olarak ertelendi — bkz. `CLAUDE.md`'deki "Known, deliberate gaps".

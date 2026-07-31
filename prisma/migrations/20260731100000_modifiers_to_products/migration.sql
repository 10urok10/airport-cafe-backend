-- Modifier sistemi kaldirildi: ekstralar artik normal bir Product (kendi
-- fiyati, kendi recetesi, "Ekstralar" kategorisinde) - siparis ekraninda
-- ayri bir kategori sekmesinden, ayri bir kalem olarak eklenir. Birden fazla
-- urunde ayni isimle tekrarlanan modifier'lar (orn. hem Americano hem
-- Latte'nin "Ekstra Shot"u) tek bir urune birlestirilir.

-- 1) Her essiz modifier ismi icin bir Product olustur.
INSERT INTO "products" ("name", "price", "category", "is_active")
SELECT DISTINCT ON ("name") "name", "price_delta", 'Ekstralar', true
FROM "modifiers"
ORDER BY "name", "id";

-- 2) Modifier'larin malzeme baglantilarini yeni urunlere kopyala (isimle
-- eslestirerek - ayni isimdeki modifier'larin malzeme etkisi zaten ayniydi,
-- DISTINCT bunu tek satira indiriyor).
INSERT INTO "product_ingredients" ("product_id", "ingredient_id", "usage_amount")
SELECT DISTINCT p."id", mi."ingredient_id", mi."usage_amount"
FROM "modifier_ingredients" mi
JOIN "modifiers" m ON m."id" = mi."modifier_id"
JOIN "products" p ON p."name" = m."name" AND p."category" = 'Ekstralar';

-- 3) Eski modifier tablolarini kaldir (FK bagimliligina gore sirali).
DROP TABLE "order_item_modifiers";
DROP TABLE "modifier_ingredients";
DROP TABLE "modifiers";

-- Bir urune ("Americano") hangi ekstralarin ("Ekstra Shot" gibi) siparis
-- ekraninda sunulacagini tanimlayan katalog eslesmesi. Bilerek hicbir
-- siparis/order_item bu tabloyu referans almiyor - boylece bir eslesme
-- gecmiste kullanilmis olsa bile bu satir FK kisitlamasi olmadan her zaman
-- silinebilir. ON DELETE CASCADE: urunlerin kendisi zaten baska FK'lar
-- yuzunden hard-delete edilemiyor (bkz. products), ama olur da bir gun
-- edilirse eslesme satirlari da otomatik temizlensin diye.
CREATE TABLE "product_extras" (
    "product_id" INTEGER NOT NULL,
    "extra_id" INTEGER NOT NULL,

    CONSTRAINT "product_extras_pkey" PRIMARY KEY ("product_id", "extra_id")
);

ALTER TABLE "product_extras" ADD CONSTRAINT "product_extras_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "product_extras" ADD CONSTRAINT "product_extras_extra_id_fkey"
    FOREIGN KEY ("extra_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

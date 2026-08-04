-- Bir siparis kaleminin, ayni siparisteki hangi "baz" urune bagli bir ekstra
-- olarak eklendigini (bkz. product_extras katalog eslesmesi) kaydeder -
-- sadece goruntuleme icindir (mutfak ekraninda "Ekstra Shot - Americano
-- icin"), fiyat/BOM/stok hesabina hic girmez. ON DELETE SET NULL: referans
-- verilen urun/varyant ileride silinirse (bugun icin bunu yapan bir endpoint
-- yok) sadece "icin" etiketi kaybolur, siparis kaydinin kendisi bozulmaz.
ALTER TABLE "order_items" ADD COLUMN "linked_to_product_id" INTEGER;
ALTER TABLE "order_items" ADD COLUMN "linked_to_variant_id" INTEGER;

ALTER TABLE "order_items" ADD CONSTRAINT "order_items_linked_to_product_id_fkey"
    FOREIGN KEY ("linked_to_product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "order_items" ADD CONSTRAINT "order_items_linked_to_variant_id_fkey"
    FOREIGN KEY ("linked_to_variant_id") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

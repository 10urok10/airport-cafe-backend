-- Order.updatedAt (@updatedAt): "en son tamamlananlar" gibi ekranlarin
-- olusturulma zamanina degil, DURUM DEGISIKLIGI zamanina gore siralanabilmesi
-- icin. Mevcut satirlar icin CURRENT_TIMESTAMP varsayilani kullanilir.
ALTER TABLE "orders" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

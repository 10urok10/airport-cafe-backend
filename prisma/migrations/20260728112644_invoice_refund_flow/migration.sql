-- Invoice.updatedAt (@updatedAt): iade (REFUNDED) gibi durum
-- degisikliklerinin ne zaman oldugunu izlemek icin. Mevcut satirlar icin
-- CURRENT_TIMESTAMP varsayilani kullanilir.
ALTER TABLE "invoices" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

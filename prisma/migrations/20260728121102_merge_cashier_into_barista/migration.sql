-- Postgres'te bir enum'dan deger dogrudan silinemez. Once mevcut CASHIER
-- kayitlarini BARISTA'ya tasiyoruz (bu asamada sutun hala eski enum
-- tipinde oldugu icin BARISTA zaten gecerli bir deger), sonra yeni (CASHIER
-- olmayan) bir enum tipi olusturup sutunu ona geciriyoruz, eskisini siliyoruz.
BEGIN;

UPDATE "users" SET "role" = 'BARISTA' WHERE "role" = 'CASHIER';

CREATE TYPE "Role_new" AS ENUM ('ADMIN', 'BARISTA');
ALTER TABLE "users" ALTER COLUMN "role" TYPE "Role_new" USING ("role"::text::"Role_new");
ALTER TYPE "Role" RENAME TO "Role_old";
ALTER TYPE "Role_new" RENAME TO "Role";
DROP TYPE "Role_old";

COMMIT;

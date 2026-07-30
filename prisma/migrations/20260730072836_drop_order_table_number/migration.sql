-- Kafenin masa servisi olmadigi (sadece tezgahtan siparis) icin
-- table_number alanini tamamen kaldiriyoruz.
ALTER TABLE "orders" DROP COLUMN "table_number";

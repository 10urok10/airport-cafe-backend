-- PIN'ler artik bcrypt ile hash'lenip saklanacagi icin, ham deger uzerindeki
-- unique kisitini kaldiriyoruz (hash'ler zaten rastgele salt yuzunden
-- veritabani seviyesinde anlamli bir "ayni PIN'i engelleme" saglamiyordu).
DROP INDEX "users_pin_code_key";

-- Personel adini, seed/idempotent upsert ve login akislari icin
-- eslesme anahtari olarak kullaniyoruz.
CREATE UNIQUE INDEX "users_name_key" ON "users"("name");

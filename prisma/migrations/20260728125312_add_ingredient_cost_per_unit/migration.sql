-- Malzemelerin birim maliyeti. Mevcut kayitlar icin varsayilan 0 - yani
-- kimse elle bir maliyet girmeden, o malzemeyi kullanan urunlerin maliyet/
-- kar marji hesabi da 0 maliyetli (dolayisiyla yaniltici %100 marj) cikar.
-- Bu bilerek yapildi: veri girilmeden yanlis bir sayi "uydurmak" yerine,
-- gercek deger girilene kadar acikca "0" gostermek daha dogru.
ALTER TABLE "ingredients" ADD COLUMN "cost_per_unit" DECIMAL(10,4) NOT NULL DEFAULT 0;

-- Urun boy varyantlari (orn. "Orta"/"Buyuk"): ayri bir Product satiri degil,
-- ayni urune bagli, kendi fiyati ve kendi recetesi olan bir alt-varlik.

CREATE TABLE "product_variants" (
    "id" SERIAL NOT NULL,
    "product_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "product_variants_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "product_variants_product_id_name_key" ON "product_variants"("product_id", "name");

ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "product_variant_ingredients" (
    "variant_id" INTEGER NOT NULL,
    "ingredient_id" INTEGER NOT NULL,
    "usage_amount" DECIMAL(10,3) NOT NULL,

    CONSTRAINT "product_variant_ingredients_pkey" PRIMARY KEY ("variant_id", "ingredient_id")
);

ALTER TABLE "product_variant_ingredients" ADD CONSTRAINT "product_variant_ingredients_variant_id_fkey"
    FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "product_variant_ingredients" ADD CONSTRAINT "product_variant_ingredients_ingredient_id_fkey"
    FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- order_items.variant_id: hangi boyun siparis edildigini kaydeder. NULL =
-- urunun varyanti yok / o an secilmedi, eski davranis (Product.price + BOM).
ALTER TABLE "order_items" ADD COLUMN "variant_id" INTEGER;

ALTER TABLE "order_items" ADD CONSTRAINT "order_items_variant_id_fkey"
    FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

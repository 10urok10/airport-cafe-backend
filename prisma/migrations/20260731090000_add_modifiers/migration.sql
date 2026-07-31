-- Urun "ekstralari" (orn. "Ekstra Shot", "Yulaf Sutu"): boydan farkli olarak
-- bir siparis kaleminde ayni anda birden fazlasi secilebilir, urunun/varyantin
-- recetesine EKLENIR (yerine gecmez).

CREATE TABLE "modifiers" (
    "id" SERIAL NOT NULL,
    "product_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "price_delta" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "modifiers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "modifiers_product_id_name_key" ON "modifiers"("product_id", "name");

ALTER TABLE "modifiers" ADD CONSTRAINT "modifiers_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "modifier_ingredients" (
    "modifier_id" INTEGER NOT NULL,
    "ingredient_id" INTEGER NOT NULL,
    "usage_amount" DECIMAL(10,3) NOT NULL,

    CONSTRAINT "modifier_ingredients_pkey" PRIMARY KEY ("modifier_id", "ingredient_id")
);

ALTER TABLE "modifier_ingredients" ADD CONSTRAINT "modifier_ingredients_modifier_id_fkey"
    FOREIGN KEY ("modifier_id") REFERENCES "modifiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "modifier_ingredients" ADD CONSTRAINT "modifier_ingredients_ingredient_id_fkey"
    FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Bir siparis kaleminde secilen modifier'lar (coktan coga). price_delta burada
-- da anlik goruntu olarak saklanir - tipki order_items.unit_price gibi.
CREATE TABLE "order_item_modifiers" (
    "order_item_id" INTEGER NOT NULL,
    "modifier_id" INTEGER NOT NULL,
    "price_delta" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "order_item_modifiers_pkey" PRIMARY KEY ("order_item_id", "modifier_id")
);

ALTER TABLE "order_item_modifiers" ADD CONSTRAINT "order_item_modifiers_order_item_id_fkey"
    FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "order_item_modifiers" ADD CONSTRAINT "order_item_modifiers_modifier_id_fkey"
    FOREIGN KEY ("modifier_id") REFERENCES "modifiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

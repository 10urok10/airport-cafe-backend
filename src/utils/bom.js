const { Prisma } = require('@prisma/client');

// Bir malzeme baglantisi listesini (ProductIngredient/ProductVariantIngredient/
// ModifierIngredient - ucu de {ingredientId, usageAmount} sekli) quantity ile
// carpip verilen haritaya ekler. Modifier'lar EKLENEN bir sey oldugu icin
// (yerine gecen degil) bu fonksiyon birden fazla kez cagrilip aynı haritaya
// birikimli olarak yazilabilir.
function addUsage(requiredByIngredient, ingredientLinks, quantity) {
  for (const bom of ingredientLinks) {
    const needed = new Prisma.Decimal(bom.usageAmount).times(quantity);
    const current = requiredByIngredient.get(bom.ingredientId) || new Prisma.Decimal(0);
    requiredByIngredient.set(bom.ingredientId, current.plus(needed));
  }
}

// Siparis kalemlerini (productId + quantity, opsiyonel variantId, opsiyonel
// modifierIds) urunlerin (veya secilmis varyantin) receteleriyle VE secilmis
// her modifier'in kendi recetesiyle carpip, ingredientId -> toplam miktar
// seklinde tek bir haritada toplar. Hem siparis olusturmada (stok dusmek icin)
// hem siparis iptalinde (stok geri eklemek icin) ayni hesaplama mantigi
// kullanilir.
//
// item.variantId varsa BOM variantMap'ten (varyanta ozel recete), yoksa
// eskisi gibi productMap'ten (urunun kendi recetesi) okunur. item.modifierIds
// varsa her biri modifierMap'ten okunup UZERINE EKLENIR (yerine gecmez) - bu
// yuzden varyantsiz/modifiersiz urunler/siparisler hicbir davranis degisikligi
// gormez.
function aggregateIngredientUsage(items, productMap, variantMap = new Map(), modifierMap = new Map()) {
  const requiredByIngredient = new Map();

  for (const item of items) {
    const baseIngredients = item.variantId
      ? variantMap.get(item.variantId).ingredients
      : productMap.get(item.productId).ingredients;
    addUsage(requiredByIngredient, baseIngredients, item.quantity);

    for (const modifierId of item.modifierIds ?? []) {
      addUsage(requiredByIngredient, modifierMap.get(modifierId).ingredients, item.quantity);
    }
  }

  return requiredByIngredient;
}

module.exports = { aggregateIngredientUsage };

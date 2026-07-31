const { Prisma } = require('@prisma/client');

// Siparis kalemlerini (productId + quantity, opsiyonel variantId) urunlerin
// (veya secilmis varyantin) receteleriyle (BOM) carpip, ingredientId ->
// toplam miktar seklinde tek bir haritada toplar. Hem siparis olusturmada
// (stok dusmek icin) hem siparis iptalinde (stok geri eklemek icin) ayni
// hesaplama mantigi kullanilir.
//
// item.variantId varsa BOM variantMap'ten (varyanta ozel recete), yoksa
// eskisi gibi productMap'ten (urunun kendi recetesi) okunur - bu yuzden
// varyantsiz urunler/siparisler hicbir davranis degisikligi gormez.
function aggregateIngredientUsage(items, productMap, variantMap = new Map()) {
  const requiredByIngredient = new Map();

  for (const item of items) {
    const ingredients = item.variantId
      ? variantMap.get(item.variantId).ingredients
      : productMap.get(item.productId).ingredients;

    for (const bom of ingredients) {
      const needed = new Prisma.Decimal(bom.usageAmount).times(item.quantity);
      const current = requiredByIngredient.get(bom.ingredientId) || new Prisma.Decimal(0);
      requiredByIngredient.set(bom.ingredientId, current.plus(needed));
    }
  }

  return requiredByIngredient;
}

module.exports = { aggregateIngredientUsage };

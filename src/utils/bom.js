const { Prisma } = require('@prisma/client');

// Siparis kalemlerini (productId + quantity) urunlerin receteleriyle (BOM)
// carpip, ingredientId -> toplam miktar seklinde tek bir haritada toplar.
// Hem siparis olusturmada (stok dusmek icin) hem siparis iptalinde
// (stok geri eklemek icin) ayni hesaplama mantigi kullanilir.
function aggregateIngredientUsage(items, productMap) {
  const requiredByIngredient = new Map();

  for (const item of items) {
    const product = productMap.get(item.productId);
    for (const bom of product.ingredients) {
      const needed = new Prisma.Decimal(bom.usageAmount).times(item.quantity);
      const current = requiredByIngredient.get(bom.ingredientId) || new Prisma.Decimal(0);
      requiredByIngredient.set(bom.ingredientId, current.plus(needed));
    }
  }

  return requiredByIngredient;
}

module.exports = { aggregateIngredientUsage };

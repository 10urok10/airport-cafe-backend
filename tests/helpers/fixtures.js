const bcrypt = require('bcryptjs');
const prisma = require('../../src/lib/prisma');

// Not: resetDatabase() ID sayaclarini sifirlamaz (deleteMany, TRUNCATE
// degildir), yani her testte uretilen ID'ler farkli olabilir. Bu yuzden
// testlerde asla "product id 1" gibi sabit bir ID varsaymayin - her zaman
// bu fonksiyonlarin dondurdugu nesnenin .id alanini kullanin.

async function createUser({ name, role, pin, isActive = true }) {
  return prisma.user.create({
    data: { name, role, pinCode: await bcrypt.hash(pin, 10), isActive },
  });
}

async function createIngredient({ name, unit, stockQuantity, minStockThreshold = 0, costPerUnit = 0 }) {
  return prisma.ingredient.create({ data: { name, unit, stockQuantity, minStockThreshold, costPerUnit } });
}

async function createProductWithRecipe({ name, price, category = 'Test', recipe = [], isActive = true }) {
  const product = await prisma.product.create({ data: { name, price, category, isActive } });

  for (const item of recipe) {
    await prisma.productIngredient.create({
      data: { productId: product.id, ingredientId: item.ingredientId, usageAmount: item.usageAmount },
    });
  }

  return product;
}

async function createVariant({ productId, name, price, recipe = [] }) {
  const variant = await prisma.productVariant.create({ data: { productId, name, price } });

  for (const item of recipe) {
    await prisma.productVariantIngredient.create({
      data: { variantId: variant.id, ingredientId: item.ingredientId, usageAmount: item.usageAmount },
    });
  }

  return variant;
}

async function createModifier({ productId, name, priceDelta, recipe = [] }) {
  const modifier = await prisma.modifier.create({ data: { productId, name, priceDelta } });

  for (const item of recipe) {
    await prisma.modifierIngredient.create({
      data: { modifierId: modifier.id, ingredientId: item.ingredientId, usageAmount: item.usageAmount },
    });
  }

  return modifier;
}

// POST /orders akisini (transaction, stok dususu vs.) atlayip dogrudan bir
// Order+Invoice olusturur. Ozellikle rapor testlerinde createdAt'i elle
// kontrol edebilmek icin gerekli - normal akista createdAt her zaman
// now() olur, "dunku siparis" gibi bir senaryo baska turlu kurulamaz.
async function createOrderWithInvoice({
  createdById,
  status = 'PENDING',
  invoiceStatus = 'PAID',
  paymentMethod = 'CASH',
  totalAmount,
  createdAt = new Date(),
  items = [],
}) {
  const order = await prisma.order.create({
    data: {
      createdById,
      status,
      createdAt,
      items: { create: items },
    },
  });

  const invoice = await prisma.invoice.create({
    data: {
      orderId: order.id,
      totalAmount,
      status: invoiceStatus,
      processedById: createdById,
      paymentMethod,
    },
  });

  return { order, invoice };
}

module.exports = {
  createUser,
  createIngredient,
  createProductWithRecipe,
  createVariant,
  createModifier,
  createOrderWithInvoice,
};

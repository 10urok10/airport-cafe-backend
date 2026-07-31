const prisma = require('../../src/lib/prisma');

// Her testten once tum tablolari bosaltir - boylece her test, onceki
// testlerden kalan veriden etkilenmeyen, bilinen bir bos durumdan baslar.
// Silme sirasi onemli: once cocuk tablolar (baska tabloya FK ile baglanan),
// sonra ebeveyn tablolar - aksi halde foreign key kisiti hata verir.
async function resetDatabase() {
  await prisma.stockTransaction.deleteMany();
  await prisma.invoice.deleteMany();
  await prisma.orderItemModifier.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.modifierIngredient.deleteMany();
  await prisma.modifier.deleteMany();
  await prisma.productVariantIngredient.deleteMany();
  await prisma.productVariant.deleteMany();
  await prisma.productIngredient.deleteMany();
  await prisma.product.deleteMany();
  await prisma.ingredient.deleteMany();
  await prisma.user.deleteMany();
}

module.exports = { resetDatabase };

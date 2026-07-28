const { PrismaClient, Role } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();

// Gercek PIN'ler burada, dogrudan degil, hash'lenmis hali veritabanina yazilir.
// Test/gelistirme icin Admin -> 1111, Barista -> 2222.
async function seedUsers() {
  const adminPinHash = await bcrypt.hash('1111', 10);
  const baristaPinHash = await bcrypt.hash('2222', 10);

  const admin = await prisma.user.upsert({
    where: { name: 'Admin' },
    update: { pinCode: adminPinHash, role: Role.ADMIN, isActive: true },
    create: { name: 'Admin', role: Role.ADMIN, pinCode: adminPinHash },
  });

  const barista = await prisma.user.upsert({
    where: { name: 'Barista' },
    update: { pinCode: baristaPinHash, role: Role.BARISTA, isActive: true },
    create: { name: 'Barista', role: Role.BARISTA, pinCode: baristaPinHash },
  });

  console.log(`Kullanicilar hazir: ${admin.name} (${admin.role}), ${barista.name} (${barista.role})`);
}

async function seedIngredients() {
  // costPerUnit: birim (gram/ml) basina yaklasik tedarik maliyeti (TL).
  // Gercek degerler tedarikciden geldikce PATCH /ingredients/:id ile
  // guncellenmeli - burasi sadece makul bir baslangic noktasi.
  const ingredientDefs = [
    { name: 'Espresso Roast Coffee', unit: 'g', stockQuantity: 5000, minStockThreshold: 500, costPerUnit: 0.4 },
    { name: 'Whole Milk', unit: 'ml', stockQuantity: 10000, minStockThreshold: 1000, costPerUnit: 0.025 },
    { name: 'Hot Water', unit: 'ml', stockQuantity: 100000, minStockThreshold: 0, costPerUnit: 0.001 },
    { name: 'Cream Cheese', unit: 'g', stockQuantity: 3000, minStockThreshold: 500, costPerUnit: 0.12 },
    { name: 'Biscuit Base', unit: 'g', stockQuantity: 2000, minStockThreshold: 300, costPerUnit: 0.08 },
    { name: 'White Sugar', unit: 'g', stockQuantity: 5000, minStockThreshold: 500, costPerUnit: 0.03 },
  ];

  // update: {} DEGIL - update'e de ayni alanlari veriyoruz. Daha once
  // PIN hash'lerinde tam bu yuzden bir hata yasamistik: bos update, zaten
  // var olan kayitlari hic guncellemiyordu.
  const ingredients = {};
  for (const def of ingredientDefs) {
    ingredients[def.name] = await prisma.ingredient.upsert({
      where: { name: def.name },
      update: def,
      create: def,
    });
  }

  console.log('Malzemeler hazir:', Object.keys(ingredients).join(', '));
  return ingredients;
}

async function seedProductsAndRecipes(ingredients) {
  const productDefs = [
    {
      name: 'Airport Latte',
      price: 65.0,
      category: 'Hot Drinks',
      recipe: [
        { ingredient: 'Espresso Roast Coffee', amount: 18 },
        { ingredient: 'Whole Milk', amount: 200 },
      ],
    },
    {
      name: 'Airport Americano',
      price: 55.0,
      category: 'Hot Drinks',
      recipe: [
        { ingredient: 'Espresso Roast Coffee', amount: 18 },
        { ingredient: 'Hot Water', amount: 150 },
      ],
    },
    {
      name: 'Cheesecake (1 Slice)',
      price: 90.0,
      category: 'Desserts',
      recipe: [
        { ingredient: 'Cream Cheese', amount: 150 },
        { ingredient: 'Biscuit Base', amount: 50 },
        { ingredient: 'White Sugar', amount: 20 },
      ],
    },
  ];

  for (const def of productDefs) {
    const product = await prisma.product.upsert({
      where: { name: def.name },
      update: { price: def.price, category: def.category },
      create: { name: def.name, price: def.price, category: def.category },
    });

    for (const item of def.recipe) {
      const ingredient = ingredients[item.ingredient];
      await prisma.productIngredient.upsert({
        where: {
          productId_ingredientId: {
            productId: product.id,
            ingredientId: ingredient.id,
          },
        },
        update: { usageAmount: item.amount },
        create: {
          productId: product.id,
          ingredientId: ingredient.id,
          usageAmount: item.amount,
        },
      });
    }

    console.log(`Urun + recete hazir: ${product.name}`);
  }
}

async function main() {
  await seedUsers();
  const ingredients = await seedIngredients();
  await seedProductsAndRecipes(ingredients);
}

main()
  .catch((err) => {
    console.error('Seed sirasinda hata olustu:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

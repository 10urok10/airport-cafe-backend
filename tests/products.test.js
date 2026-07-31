const request = require('supertest');
const { Role } = require('@prisma/client');
const app = require('../src/app');
const prisma = require('../src/lib/prisma');
const { useCleanDatabase } = require('./helpers/lifecycle');
const {
  createUser,
  createIngredient,
  createProductWithRecipe,
  createVariant,
  createModifier,
} = require('./helpers/fixtures');

useCleanDatabase();

async function loginAs(role, pin) {
  await createUser({ name: `Test ${role}`, role, pin });
  const res = await request(app).post('/auth/login').send({ pinCode: pin });
  return res.body.token;
}

describe('GET /products', () => {
  test('varsayilan olarak sadece aktif urunleri doner', async () => {
    const token = await loginAs(Role.BARISTA, '1111');
    await createProductWithRecipe({ name: 'Aktif Urun', price: 50 });
    await createProductWithRecipe({ name: 'Pasif Urun', price: 40, isActive: false });

    const res = await request(app).get('/products').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const names = res.body.products.map((p) => p.name);
    expect(names).toContain('Aktif Urun');
    expect(names).not.toContain('Pasif Urun');
  });

  test('?includeInactive=true pasif urunleri de doner', async () => {
    const token = await loginAs(Role.BARISTA, '1111');
    await createProductWithRecipe({ name: 'Pasif Urun', price: 40, isActive: false });

    const res = await request(app).get('/products?includeInactive=true').set('Authorization', `Bearer ${token}`);

    expect(res.body.products.map((p) => p.name)).toContain('Pasif Urun');
  });

  test('urunler receteleriyle (BOM) birlikte doner', async () => {
    const token = await loginAs(Role.BARISTA, '1111');
    const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100 });
    await createProductWithRecipe({
      name: 'Latte',
      price: 65,
      recipe: [{ ingredientId: coffee.id, usageAmount: 18 }],
    });

    const res = await request(app).get('/products').set('Authorization', `Bearer ${token}`);

    const latte = res.body.products.find((p) => p.name === 'Latte');
    expect(latte.ingredients).toHaveLength(1);
    expect(latte.ingredients[0].ingredient.name).toBe('Kahve');
  });

  test('urunler varyantlariyla (boy secenekleri), fiyata gore artan sirada doner', async () => {
    const token = await loginAs(Role.BARISTA, '1111');
    const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100 });
    const americano = await createProductWithRecipe({ name: 'Americano', price: 55 });
    await createVariant({
      productId: americano.id,
      name: 'Buyuk',
      price: 70,
      recipe: [{ ingredientId: coffee.id, usageAmount: 25 }],
    });
    await createVariant({
      productId: americano.id,
      name: 'Orta',
      price: 55,
      recipe: [{ ingredientId: coffee.id, usageAmount: 18 }],
    });

    const res = await request(app).get('/products').set('Authorization', `Bearer ${token}`);

    const product = res.body.products.find((p) => p.name === 'Americano');
    expect(product.variants).toHaveLength(2);
    expect(product.variants.map((v) => v.name)).toEqual(['Orta', 'Buyuk']); // fiyata gore artan
    expect(product.variants[0].ingredients[0].ingredient.name).toBe('Kahve');
  });

  test('token olmadan 401 doner', async () => {
    const res = await request(app).get('/products');
    expect(res.status).toBe(401);
  });
});

describe('GET /products/:id', () => {
  test('var olan urunu doner', async () => {
    const token = await loginAs(Role.BARISTA, '1111');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app).get(`/products/${product.id}`).set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.product.name).toBe('Latte');
  });

  test('olmayan urun icin 404 doner', async () => {
    const token = await loginAs(Role.BARISTA, '1111');
    const res = await request(app).get('/products/999999').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });
});

describe('PATCH /products/:id', () => {
  test('sadece gonderilen alan degisir, digerleri oldugu gibi kalir', async () => {
    const token = await loginAs(Role.ADMIN, '6666');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65, category: 'Hot Drinks' });

    const res = await request(app)
      .patch(`/products/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ price: 75 });

    expect(res.status).toBe(200);
    expect(res.body.product.price).toBe('75');
    expect(res.body.product.name).toBe('Latte');
    expect(res.body.product.category).toBe('Hot Drinks');
  });

  test('isActive: false ile urun pasife alinabilir', async () => {
    const token = await loginAs(Role.ADMIN, '7777');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app)
      .patch(`/products/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ isActive: false });

    expect(res.status).toBe(200);
    expect(res.body.product.isActive).toBe(false);

    const listRes = await request(app).get('/products').set('Authorization', `Bearer ${token}`);
    expect(listRes.body.products.map((p) => p.name)).not.toContain('Latte');
  });

  test('BARISTA 403 alir', async () => {
    const token = await loginAs(Role.BARISTA, '8888');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app)
      .patch(`/products/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ price: 99 });

    expect(res.status).toBe(403);
  });

  test('olmayan urun icin 404 doner', async () => {
    const token = await loginAs(Role.ADMIN, '9999');
    const res = await request(app)
      .patch('/products/999999')
      .set('Authorization', `Bearer ${token}`)
      .send({ price: 99 });
    expect(res.status).toBe(404);
  });

  test('bos body ile 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '1010');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app)
      .patch(`/products/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(res.status).toBe(400);
  });

  test('gecersiz price ile 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '1212');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app)
      .patch(`/products/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ price: -5 });

    expect(res.status).toBe(400);
  });

  test('baska bir urunle ayni isme guncellenirse 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '1313');
    await createProductWithRecipe({ name: 'Americano', price: 55 });
    const latte = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app)
      .patch(`/products/${latte.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Americano' });

    expect(res.status).toBe(400);
  });
});

describe('POST /products/:id/ingredients', () => {
  test('ADMIN yeni recete satiri ekleyebilir', async () => {
    const token = await loginAs(Role.ADMIN, '2222');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });
    const ingredient = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500 });

    const res = await request(app)
      .post(`/products/${product.id}/ingredients`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ingredientId: ingredient.id, usageAmount: 200 });

    expect(res.status).toBe(200);
    expect(res.body.bomEntry.usageAmount).toBe('200');
  });

  test('ayni urun+malzeme tekrar gonderilirse miktari gunceller, ikinci satir olusmaz', async () => {
    const token = await loginAs(Role.ADMIN, '2222');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });
    const ingredient = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500 });

    await request(app)
      .post(`/products/${product.id}/ingredients`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ingredientId: ingredient.id, usageAmount: 200 });

    const res = await request(app)
      .post(`/products/${product.id}/ingredients`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ingredientId: ingredient.id, usageAmount: 250 });

    expect(res.body.bomEntry.usageAmount).toBe('250');

    const count = await prisma.productIngredient.count({
      where: { productId: product.id, ingredientId: ingredient.id },
    });
    expect(count).toBe(1);
  });

  test('BARISTA 403 alir', async () => {
    const token = await loginAs(Role.BARISTA, '3333');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });
    const ingredient = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500 });

    const res = await request(app)
      .post(`/products/${product.id}/ingredients`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ingredientId: ingredient.id, usageAmount: 200 });

    expect(res.status).toBe(403);
  });

  test('olmayan urun icin 404 doner', async () => {
    const token = await loginAs(Role.ADMIN, '4444');
    const ingredient = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500 });

    const res = await request(app)
      .post('/products/999999/ingredients')
      .set('Authorization', `Bearer ${token}`)
      .send({ ingredientId: ingredient.id, usageAmount: 200 });

    expect(res.status).toBe(404);
  });

  test('olmayan malzeme icin 404 doner', async () => {
    const token = await loginAs(Role.ADMIN, '5555');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app)
      .post(`/products/${product.id}/ingredients`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ingredientId: 999999, usageAmount: 200 });

    expect(res.status).toBe(404);
  });
});

describe('DELETE /products/:id/ingredients/:ingredientId', () => {
  test('ADMIN bir recete satirini silebilir', async () => {
    const token = await loginAs(Role.ADMIN, '1414');
    const ingredient = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500 });
    const product = await createProductWithRecipe({
      name: 'Latte',
      price: 65,
      recipe: [{ ingredientId: ingredient.id, usageAmount: 200 }],
    });

    const res = await request(app)
      .delete(`/products/${product.id}/ingredients/${ingredient.id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(204);

    const count = await prisma.productIngredient.count({
      where: { productId: product.id, ingredientId: ingredient.id },
    });
    expect(count).toBe(0);
  });

  test('urunun diger recete satirlarini etkilemez', async () => {
    const token = await loginAs(Role.ADMIN, '1515');
    const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100 });
    const milk = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500 });
    const product = await createProductWithRecipe({
      name: 'Latte',
      price: 65,
      recipe: [
        { ingredientId: coffee.id, usageAmount: 18 },
        { ingredientId: milk.id, usageAmount: 200 },
      ],
    });

    await request(app)
      .delete(`/products/${product.id}/ingredients/${milk.id}`)
      .set('Authorization', `Bearer ${token}`);

    const remaining = await prisma.productIngredient.findMany({ where: { productId: product.id } });
    expect(remaining).toHaveLength(1);
    expect(remaining[0].ingredientId).toBe(coffee.id);
  });

  test('BARISTA 403 alir', async () => {
    const token = await loginAs(Role.BARISTA, '1616');
    const ingredient = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500 });
    const product = await createProductWithRecipe({
      name: 'Latte',
      price: 65,
      recipe: [{ ingredientId: ingredient.id, usageAmount: 200 }],
    });

    const res = await request(app)
      .delete(`/products/${product.id}/ingredients/${ingredient.id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);

    const count = await prisma.productIngredient.count({
      where: { productId: product.id, ingredientId: ingredient.id },
    });
    expect(count).toBe(1); // silinmedi
  });

  test('var olmayan recete satiri icin 404 doner', async () => {
    const token = await loginAs(Role.ADMIN, '1717');
    const ingredient = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500 });
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 }); // recete bos

    const res = await request(app)
      .delete(`/products/${product.id}/ingredients/${ingredient.id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});

describe('POST /products/:id/variants', () => {
  test('ADMIN yeni varyant olusturabilir', async () => {
    const token = await loginAs(Role.ADMIN, '2020');
    const product = await createProductWithRecipe({ name: 'Americano', price: 55 });

    const res = await request(app)
      .post(`/products/${product.id}/variants`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Buyuk', price: 70 });

    expect(res.status).toBe(201);
    expect(res.body.variant).toMatchObject({ productId: product.id, name: 'Buyuk', price: '70' });
  });

  test('ayni urunde ayni isimle ikinci varyant 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '2021');
    const product = await createProductWithRecipe({ name: 'Americano', price: 55 });
    await createVariant({ productId: product.id, name: 'Buyuk', price: 70 });

    const res = await request(app)
      .post(`/products/${product.id}/variants`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Buyuk', price: 75 });

    expect(res.status).toBe(400);
  });

  test('BARISTA 403 alir', async () => {
    const token = await loginAs(Role.BARISTA, '2022');
    const product = await createProductWithRecipe({ name: 'Americano', price: 55 });

    const res = await request(app)
      .post(`/products/${product.id}/variants`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Buyuk', price: 70 });

    expect(res.status).toBe(403);
  });

  test('olmayan urun icin 404 doner', async () => {
    const token = await loginAs(Role.ADMIN, '2023');
    const res = await request(app)
      .post('/products/999999/variants')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Buyuk', price: 70 });
    expect(res.status).toBe(404);
  });

  test('gecersiz price ile 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '2024');
    const product = await createProductWithRecipe({ name: 'Americano', price: 55 });

    const res = await request(app)
      .post(`/products/${product.id}/variants`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Buyuk', price: -5 });

    expect(res.status).toBe(400);
  });
});

describe('PATCH /products/:id/variants/:variantId', () => {
  test('fiyat guncellenebilir, isim degismez', async () => {
    const token = await loginAs(Role.ADMIN, '2025');
    const product = await createProductWithRecipe({ name: 'Americano', price: 55 });
    const variant = await createVariant({ productId: product.id, name: 'Buyuk', price: 70 });

    const res = await request(app)
      .patch(`/products/${product.id}/variants/${variant.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ price: 75 });

    expect(res.status).toBe(200);
    expect(res.body.variant.price).toBe('75');
    expect(res.body.variant.name).toBe('Buyuk');
  });

  test('olmayan varyant icin 404 doner', async () => {
    const token = await loginAs(Role.ADMIN, '2026');
    const product = await createProductWithRecipe({ name: 'Americano', price: 55 });

    const res = await request(app)
      .patch(`/products/${product.id}/variants/999999`)
      .set('Authorization', `Bearer ${token}`)
      .send({ price: 75 });

    expect(res.status).toBe(404);
  });
});

describe('DELETE /products/:id/variants/:variantId', () => {
  test('kullanilmamis varyant silinebilir', async () => {
    const token = await loginAs(Role.ADMIN, '2027');
    const product = await createProductWithRecipe({ name: 'Americano', price: 55 });
    const variant = await createVariant({ productId: product.id, name: 'Buyuk', price: 70 });

    const res = await request(app)
      .delete(`/products/${product.id}/variants/${variant.id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(204);
    expect(await prisma.productVariant.count({ where: { id: variant.id } })).toBe(0);
  });

  test('bir sipariste kullanilmis varyant silinemez (400)', async () => {
    const token = await loginAs(Role.ADMIN, '2028');
    const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100 });
    const product = await createProductWithRecipe({ name: 'Americano', price: 55 });
    const variant = await createVariant({
      productId: product.id,
      name: 'Buyuk',
      price: 70,
      recipe: [{ ingredientId: coffee.id, usageAmount: 25 }],
    });

    await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: product.id, variantId: variant.id, quantity: 1 }] });

    const res = await request(app)
      .delete(`/products/${product.id}/variants/${variant.id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(400);
    // Generic "Gecersiz istek verisi" fallback'ine degil, acik bir mesaja
    // dusmeli - admin NEDEN silemedigini anlayabilsin diye.
    expect(res.body.error).toBe('Bu boy en az bir sipariste kullanilmis, silinemez.');
    expect(await prisma.productVariant.count({ where: { id: variant.id } })).toBe(1); // silinmedi
  });

  test('BARISTA 403 alir', async () => {
    const token = await loginAs(Role.BARISTA, '2029');
    const product = await createProductWithRecipe({ name: 'Americano', price: 55 });
    const variant = await createVariant({ productId: product.id, name: 'Buyuk', price: 70 });

    const res = await request(app)
      .delete(`/products/${product.id}/variants/${variant.id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });
});

describe('POST /products/:id/variants/:variantId/ingredients', () => {
  test('ADMIN varyanta recete satiri ekleyebilir, urunun kendi receteni etkilemez', async () => {
    const token = await loginAs(Role.ADMIN, '2030');
    const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100 });
    const product = await createProductWithRecipe({
      name: 'Americano',
      price: 55,
      recipe: [{ ingredientId: coffee.id, usageAmount: 18 }],
    });
    const variant = await createVariant({ productId: product.id, name: 'Buyuk', price: 70 });

    const res = await request(app)
      .post(`/products/${product.id}/variants/${variant.id}/ingredients`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ingredientId: coffee.id, usageAmount: 25 });

    expect(res.status).toBe(200);
    expect(res.body.bomEntry.usageAmount).toBe('25');

    const productLevel = await prisma.productIngredient.findUnique({
      where: { productId_ingredientId: { productId: product.id, ingredientId: coffee.id } },
    });
    expect(productLevel.usageAmount.toString()).toBe('18'); // urunun kendi recetesi degismedi
  });

  test('baska urunun varyantina eklemeye calisirsa 404 doner', async () => {
    const token = await loginAs(Role.ADMIN, '2031');
    const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100 });
    const productA = await createProductWithRecipe({ name: 'Americano', price: 55 });
    const productB = await createProductWithRecipe({ name: 'Latte', price: 65 });
    const variantOfB = await createVariant({ productId: productB.id, name: 'Buyuk', price: 80 });

    const res = await request(app)
      .post(`/products/${productA.id}/variants/${variantOfB.id}/ingredients`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ingredientId: coffee.id, usageAmount: 25 });

    expect(res.status).toBe(404);
  });
});

describe('DELETE /products/:id/variants/:variantId/ingredients/:ingredientId', () => {
  test('ADMIN varyant recetesinden bir satiri silebilir', async () => {
    const token = await loginAs(Role.ADMIN, '2032');
    const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100 });
    const product = await createProductWithRecipe({ name: 'Americano', price: 55 });
    const variant = await createVariant({
      productId: product.id,
      name: 'Buyuk',
      price: 70,
      recipe: [{ ingredientId: coffee.id, usageAmount: 25 }],
    });

    const res = await request(app)
      .delete(`/products/${product.id}/variants/${variant.id}/ingredients/${coffee.id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(204);
    const count = await prisma.productVariantIngredient.count({
      where: { variantId: variant.id, ingredientId: coffee.id },
    });
    expect(count).toBe(0);
  });
});

describe('POST /products/:id/modifiers', () => {
  test('ADMIN yeni modifier olusturabilir, priceDelta 0 olabilir', async () => {
    const token = await loginAs(Role.ADMIN, '3020');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app)
      .post(`/products/${product.id}/modifiers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Sekersiz', priceDelta: 0 });

    expect(res.status).toBe(201);
    expect(res.body.modifier).toMatchObject({ productId: product.id, name: 'Sekersiz', priceDelta: '0' });
  });

  test('negatif priceDelta 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '3021');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app)
      .post(`/products/${product.id}/modifiers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ekstra Shot', priceDelta: -5 });

    expect(res.status).toBe(400);
  });

  test('ayni urunde ayni isimle ikinci modifier 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '3022');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });
    await createModifier({ productId: product.id, name: 'Ekstra Shot', priceDelta: 10 });

    const res = await request(app)
      .post(`/products/${product.id}/modifiers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ekstra Shot', priceDelta: 12 });

    expect(res.status).toBe(400);
  });

  test('BARISTA 403 alir', async () => {
    const token = await loginAs(Role.BARISTA, '3023');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app)
      .post(`/products/${product.id}/modifiers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ekstra Shot', priceDelta: 10 });

    expect(res.status).toBe(403);
  });
});

describe('PATCH /products/:id/modifiers/:modifierId', () => {
  test('priceDelta guncellenebilir', async () => {
    const token = await loginAs(Role.ADMIN, '3024');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });
    const modifier = await createModifier({ productId: product.id, name: 'Ekstra Shot', priceDelta: 10 });

    const res = await request(app)
      .patch(`/products/${product.id}/modifiers/${modifier.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ priceDelta: 12 });

    expect(res.status).toBe(200);
    expect(res.body.modifier.priceDelta).toBe('12');
  });

  test('olmayan modifier icin 404 doner', async () => {
    const token = await loginAs(Role.ADMIN, '3025');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app)
      .patch(`/products/${product.id}/modifiers/999999`)
      .set('Authorization', `Bearer ${token}`)
      .send({ priceDelta: 12 });

    expect(res.status).toBe(404);
  });
});

describe('DELETE /products/:id/modifiers/:modifierId', () => {
  test('kullanilmamis modifier silinebilir', async () => {
    const token = await loginAs(Role.ADMIN, '3026');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });
    const modifier = await createModifier({ productId: product.id, name: 'Ekstra Shot', priceDelta: 10 });

    const res = await request(app)
      .delete(`/products/${product.id}/modifiers/${modifier.id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(204);
    expect(await prisma.modifier.count({ where: { id: modifier.id } })).toBe(0);
  });

  test('bir sipariste kullanilmis modifier silinemez (400)', async () => {
    const token = await loginAs(Role.ADMIN, '3027');
    const modifier = await (async () => {
      const product = await createProductWithRecipe({ name: 'Latte', price: 65 });
      const m = await createModifier({ productId: product.id, name: 'Ekstra Shot', priceDelta: 10 });
      await request(app)
        .post('/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({ paymentMethod: 'CASH', items: [{ productId: product.id, modifierIds: [m.id], quantity: 1 }] });
      return m;
    })();

    const res = await request(app)
      .delete(`/products/${modifier.productId}/modifiers/${modifier.id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Bu ekstra en az bir sipariste kullanilmis, silinemez.');
    expect(await prisma.modifier.count({ where: { id: modifier.id } })).toBe(1); // silinmedi
  });

  test('BARISTA 403 alir', async () => {
    const token = await loginAs(Role.BARISTA, '3028');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });
    const modifier = await createModifier({ productId: product.id, name: 'Ekstra Shot', priceDelta: 10 });

    const res = await request(app)
      .delete(`/products/${product.id}/modifiers/${modifier.id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });
});

describe('POST /products/:id/modifiers/:modifierId/ingredients', () => {
  test('ADMIN modifier\'a recete satiri ekleyebilir, urunun kendi recetesini etkilemez', async () => {
    const token = await loginAs(Role.ADMIN, '3029');
    const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100 });
    const product = await createProductWithRecipe({
      name: 'Latte',
      price: 65,
      recipe: [{ ingredientId: coffee.id, usageAmount: 18 }],
    });
    const modifier = await createModifier({ productId: product.id, name: 'Ekstra Shot', priceDelta: 10 });

    const res = await request(app)
      .post(`/products/${product.id}/modifiers/${modifier.id}/ingredients`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ingredientId: coffee.id, usageAmount: 18 });

    expect(res.status).toBe(200);
    expect(res.body.bomEntry.usageAmount).toBe('18');

    const productLevel = await prisma.productIngredient.findUnique({
      where: { productId_ingredientId: { productId: product.id, ingredientId: coffee.id } },
    });
    expect(productLevel.usageAmount.toString()).toBe('18'); // urunun kendi recetesi degismedi
  });

  test('baska urunun modifier\'ina eklemeye calisirsa 404 doner', async () => {
    const token = await loginAs(Role.ADMIN, '3030');
    const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100 });
    const productA = await createProductWithRecipe({ name: 'Americano', price: 55 });
    const productB = await createProductWithRecipe({ name: 'Latte', price: 65 });
    const modifierOfB = await createModifier({ productId: productB.id, name: 'Ekstra Shot', priceDelta: 10 });

    const res = await request(app)
      .post(`/products/${productA.id}/modifiers/${modifierOfB.id}/ingredients`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ingredientId: coffee.id, usageAmount: 18 });

    expect(res.status).toBe(404);
  });
});

describe('DELETE /products/:id/modifiers/:modifierId/ingredients/:ingredientId', () => {
  test('ADMIN modifier recetesinden bir satiri silebilir', async () => {
    const token = await loginAs(Role.ADMIN, '3031');
    const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100 });
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });
    const modifier = await createModifier({
      productId: product.id,
      name: 'Ekstra Shot',
      priceDelta: 10,
      recipe: [{ ingredientId: coffee.id, usageAmount: 18 }],
    });

    const res = await request(app)
      .delete(`/products/${product.id}/modifiers/${modifier.id}/ingredients/${coffee.id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(204);
    const count = await prisma.modifierIngredient.count({
      where: { modifierId: modifier.id, ingredientId: coffee.id },
    });
    expect(count).toBe(0);
  });
});

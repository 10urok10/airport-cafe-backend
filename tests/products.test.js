const request = require('supertest');
const { Role } = require('@prisma/client');
const app = require('../src/app');
const prisma = require('../src/lib/prisma');
const { useCleanDatabase } = require('./helpers/lifecycle');
const { createUser, createIngredient, createProductWithRecipe } = require('./helpers/fixtures');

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

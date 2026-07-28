const request = require('supertest');
const { Role } = require('@prisma/client');
const app = require('../src/app');
const { useCleanDatabase } = require('./helpers/lifecycle');
const { createUser, createIngredient, createProductWithRecipe } = require('./helpers/fixtures');

useCleanDatabase();

async function loginAs(role, pin) {
  await createUser({ name: `Test ${role}`, role, pin });
  const res = await request(app).post('/auth/login').send({ pinCode: pin });
  return res.body.token;
}

// ONEMLI: supertest'in normal .send({price: 1e400}) cagrisi bu hatalari
// YAKALAYAMAZ, cunku JS'in kendi JSON.stringify()'i Infinity'i istemci
// tarafinda sessizce null'a cevirir - hatali deger sunucuya hic ulasmaz.
// Bu regresyon testleri, gercek hatayi yeniden uretmek icin ham JSON
// metnini (JSON.parse'in Infinity'i SESSIZCE kabul ettigi bicimde) elle
// gonderiyor - tipki bir curl istegi gibi.
function rawJsonRequest(agent, body) {
  return agent.set('Content-Type', 'application/json').send(body);
}

describe('Asiri buyuk sayisal deger (Infinity) korumasi', () => {
  test('POST /products: price=Infinity 400 doner (500 degil)', async () => {
    const token = await loginAs(Role.ADMIN, '1111');

    const res = await rawJsonRequest(
      request(app).post('/products').set('Authorization', `Bearer ${token}`),
      '{"name":"Asiri Fiyat","price":1e400,"category":"Test"}'
    );

    expect(res.status).toBe(400);
  });

  test('PATCH /products/:id: price=Infinity 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '2222');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await rawJsonRequest(
      request(app).patch(`/products/${product.id}`).set('Authorization', `Bearer ${token}`),
      '{"price":1e400}'
    );

    expect(res.status).toBe(400);
  });

  test('POST /products/:id/ingredients: usageAmount=Infinity 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '3333');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });
    const ingredient = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500 });

    const res = await rawJsonRequest(
      request(app).post(`/products/${product.id}/ingredients`).set('Authorization', `Bearer ${token}`),
      `{"ingredientId":${ingredient.id},"usageAmount":1e400}`
    );

    expect(res.status).toBe(400);
  });

  test('POST /orders: taxRate=Infinity 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '4444');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await rawJsonRequest(
      request(app).post('/orders').set('Authorization', `Bearer ${token}`),
      `{"tableNumber":1,"paymentMethod":"CASH","taxRate":1e400,"items":[{"productId":${product.id},"quantity":1}]}`
    );

    expect(res.status).toBe(400);
  });

  test('POST /orders: discount=Infinity 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '5555');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await rawJsonRequest(
      request(app).post('/orders').set('Authorization', `Bearer ${token}`),
      `{"tableNumber":1,"paymentMethod":"CASH","discount":1e400,"items":[{"productId":${product.id},"quantity":1}]}`
    );

    expect(res.status).toBe(400);
  });

  test('POST /ingredients/:id/stock-adjustments: changeAmount=Infinity 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '6666');
    const ingredient = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500 });

    const res = await rawJsonRequest(
      request(app).post(`/ingredients/${ingredient.id}/stock-adjustments`).set('Authorization', `Bearer ${token}`),
      '{"changeAmount":1e400,"reason":"RESTOCK"}'
    );

    expect(res.status).toBe(400);
  });

  test('PATCH /ingredients/:id: minStockThreshold=Infinity 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '7777');
    const ingredient = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500 });

    const res = await rawJsonRequest(
      request(app).patch(`/ingredients/${ingredient.id}`).set('Authorization', `Bearer ${token}`),
      '{"minStockThreshold":1e400}'
    );

    expect(res.status).toBe(400);
  });

  test('PATCH /ingredients/:id: costPerUnit=Infinity 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '8888');
    const ingredient = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500 });

    const res = await rawJsonRequest(
      request(app).patch(`/ingredients/${ingredient.id}`).set('Authorization', `Bearer ${token}`),
      '{"costPerUnit":1e400}'
    );

    expect(res.status).toBe(400);
  });
});

describe('idempotencyKey tip korumasi', () => {
  test('idempotencyKey sayi olarak gonderilirse 400 doner (500 degil)', async () => {
    const token = await loginAs(Role.ADMIN, '9999');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await rawJsonRequest(
      request(app).post('/orders').set('Authorization', `Bearer ${token}`),
      `{"tableNumber":1,"paymentMethod":"CASH","idempotencyKey":12345,"items":[{"productId":${product.id},"quantity":1}]}`
    );

    expect(res.status).toBe(400);
  });

  test('gecerli string idempotencyKey normal calisir', async () => {
    const token = await loginAs(Role.ADMIN, '1010');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        tableNumber: 1,
        paymentMethod: 'CASH',
        idempotencyKey: 'gecerli-anahtar-001',
        items: [{ productId: product.id, quantity: 1 }],
      });

    expect(res.status).toBe(201);
  });
});

describe('Postgres Int32 sinirini asan ID/sayi korumasi', () => {
  // Number.isInteger(1e20) JS'te TRUE doner (virgulsuz bir kayan nokta
  // sayisi "tam sayi" sayilir), ama Postgres'in Int sutunu 32-bit ile
  // sinirli. Bu deger, gercek bir siparis/urun/malzeme ID'si gibi
  // GORUNUR ama Prisma katmaninda yakalanamayan bir hataya yol acardi.
  const HUGE_ID = 99999999999999999999;

  test('GET /orders/:id: asiri buyuk id 400 doner (500 degil)', async () => {
    const token = await loginAs(Role.ADMIN, '2020');
    const res = await request(app).get(`/orders/${HUGE_ID}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  test('PATCH /orders/:id/status: asiri buyuk id 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '2121');
    const res = await request(app)
      .patch(`/orders/${HUGE_ID}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'PREPARING' });
    expect(res.status).toBe(400);
  });

  test('GET /products/:id: asiri buyuk id 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '2222');
    const res = await request(app).get(`/products/${HUGE_ID}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  test('PATCH /ingredients/:id: asiri buyuk id 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '2323');
    const res = await request(app)
      .patch(`/ingredients/${HUGE_ID}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ minStockThreshold: 5 });
    expect(res.status).toBe(400);
  });

  test('PATCH /users/:id: asiri buyuk id 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '2424');
    const res = await request(app)
      .patch(`/users/${HUGE_ID}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ isActive: false });
    expect(res.status).toBe(400);
  });

  test('POST /orders: asiri buyuk tableNumber 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '2525');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ tableNumber: HUGE_ID, paymentMethod: 'CASH', items: [{ productId: product.id, quantity: 1 }] });

    expect(res.status).toBe(400);
  });

  test('POST /orders: asiri buyuk quantity 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '2626');
    const product = await createProductWithRecipe({ name: 'Latte', price: 65 });

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ tableNumber: 1, paymentMethod: 'CASH', items: [{ productId: product.id, quantity: HUGE_ID }] });

    expect(res.status).toBe(400);
  });
});

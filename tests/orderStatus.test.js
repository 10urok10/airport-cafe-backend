const request = require('supertest');
const { Role } = require('@prisma/client');
const app = require('../src/app');
const prisma = require('../src/lib/prisma');
const { useCleanDatabase } = require('./helpers/lifecycle');
const { createUser, createIngredient, createProductWithRecipe } = require('./helpers/fixtures');

useCleanDatabase();

async function setupCafeWithOrder(itemQuantity = 1) {
  await createUser({ name: 'Barista', role: Role.BARISTA, pin: '2222' });
  const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100, minStockThreshold: 10 });
  const milk = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500, minStockThreshold: 50 });
  const latte = await createProductWithRecipe({
    name: 'Latte',
    price: 65,
    recipe: [
      { ingredientId: coffee.id, usageAmount: 18 },
      { ingredientId: milk.id, usageAmount: 200 },
    ],
  });

  const loginRes = await request(app).post('/auth/login').send({ pinCode: '2222' });
  const token = loginRes.body.token;

  const orderRes = await request(app)
    .post('/orders')
    .set('Authorization', `Bearer ${token}`)
    .send({ tableNumber: 1, paymentMethod: 'CASH', items: [{ productId: latte.id, quantity: itemQuantity }] });

  return { token, coffee, milk, orderId: orderRes.body.order.id };
}

describe('PATCH /orders/:id/status', () => {
  test('PENDING -> PREPARING -> COMPLETED gecisleri basarili olur', async () => {
    const { token, orderId } = await setupCafeWithOrder();

    const toPreparing = await request(app)
      .patch(`/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'PREPARING' });
    expect(toPreparing.status).toBe(200);
    expect(toPreparing.body.order.status).toBe('PREPARING');

    const toCompleted = await request(app)
      .patch(`/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'COMPLETED' });
    expect(toCompleted.status).toBe(200);
    expect(toCompleted.body.order.status).toBe('COMPLETED');
  });

  test('terminal durumdan (COMPLETED) baska duruma gecis 400 doner', async () => {
    const { token, orderId } = await setupCafeWithOrder();

    await request(app).patch(`/orders/${orderId}/status`).set('Authorization', `Bearer ${token}`).send({ status: 'PREPARING' });
    await request(app).patch(`/orders/${orderId}/status`).set('Authorization', `Bearer ${token}`).send({ status: 'COMPLETED' });

    const res = await request(app)
      .patch(`/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'CANCELLED' });

    expect(res.status).toBe(400);
  });

  test('CANCELLED: dusen stok geri yuklenir ve CANCELLATION_REVERSAL loglanir', async () => {
    const { token, coffee, milk, orderId } = await setupCafeWithOrder();

    const res = await request(app)
      .patch(`/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'CANCELLED' });

    expect(res.status).toBe(200);

    const updatedCoffee = await prisma.ingredient.findUnique({ where: { id: coffee.id } });
    const updatedMilk = await prisma.ingredient.findUnique({ where: { id: milk.id } });
    expect(updatedCoffee.stockQuantity.toString()).toBe('100'); // tamamen geri geldi
    expect(updatedMilk.stockQuantity.toString()).toBe('500');

    const reversals = await prisma.stockTransaction.findMany({ where: { reason: 'CANCELLATION_REVERSAL' } });
    expect(reversals).toHaveLength(2); // kahve + sut
  });

  test('CANCELLED: fatura PAID -> REFUNDED olur', async () => {
    const { token, orderId } = await setupCafeWithOrder();

    const res = await request(app)
      .patch(`/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'CANCELLED' });

    expect(res.body.order.invoice.status).toBe('REFUNDED');
  });

  test('ayni siparise es zamanli iki iptal isteginden SADECE BIRI basarili olur (409)', async () => {
    const { token, orderId } = await setupCafeWithOrder();

    const [res1, res2] = await Promise.all([
      request(app).patch(`/orders/${orderId}/status`).set('Authorization', `Bearer ${token}`).send({ status: 'CANCELLED' }),
      request(app).patch(`/orders/${orderId}/status`).set('Authorization', `Bearer ${token}`).send({ status: 'CANCELLED' }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // Stok sadece BIR kez geri eklenmis olmali (cift restore olmamali).
    const reversals = await prisma.stockTransaction.findMany({ where: { reason: 'CANCELLATION_REVERSAL' } });
    expect(reversals).toHaveLength(2); // kahve + sut, ikisi de tek sefer
  });

  test('olmayan siparis icin 404 doner', async () => {
    const { token } = await setupCafeWithOrder();

    const res = await request(app)
      .patch('/orders/999999/status')
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'PREPARING' });

    expect(res.status).toBe(404);
  });
});

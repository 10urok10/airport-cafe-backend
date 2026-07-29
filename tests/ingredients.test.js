const request = require('supertest');
const { Role } = require('@prisma/client');
const app = require('../src/app');
const prisma = require('../src/lib/prisma');
const { useCleanDatabase } = require('./helpers/lifecycle');
const { createUser, createIngredient } = require('./helpers/fixtures');

useCleanDatabase();

async function setupStaffAndIngredient(stockQuantity, minStockThreshold) {
  await createUser({ name: 'Barista', role: Role.BARISTA, pin: '2222' });
  const ingredient = await createIngredient({
    name: 'Krem Peynir',
    unit: 'g',
    stockQuantity,
    minStockThreshold,
  });
  const loginRes = await request(app).post('/auth/login').send({ pinCode: '2222' });
  return { token: loginRes.body.token, ingredient };
}

async function loginAs(role, pin) {
  await createUser({ name: `Test ${role}`, role, pin });
  const res = await request(app).post('/auth/login').send({ pinCode: pin });
  return res.body.token;
}

describe('POST /ingredients', () => {
  test('ADMIN yeni malzeme olusturabilir, varsayilanlar dogru uygulanir', async () => {
    const token = await loginAs(Role.ADMIN, '1111');

    const res = await request(app)
      .post('/ingredients')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Vanilya Surubu', unit: 'ml', stockQuantity: 500 });

    expect(res.status).toBe(201);
    expect(res.body.ingredient.name).toBe('Vanilya Surubu');
    expect(res.body.ingredient.stockQuantity).toBe('500');
    expect(res.body.ingredient.minStockThreshold).toBe('0'); // verilmedi, varsayilan
    expect(res.body.ingredient.costPerUnit).toBe('0'); // verilmedi, varsayilan
  });

  test('baslangic stogu sifirdan buyukse INITIAL_STOCK olarak loglanir', async () => {
    const token = await loginAs(Role.ADMIN, '2222');

    const res = await request(app)
      .post('/ingredients')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Karamel Surubu', unit: 'ml', stockQuantity: 750, costPerUnit: 0.5 });

    const tx = await prisma.stockTransaction.findFirst({ where: { ingredientId: res.body.ingredient.id } });
    expect(tx.reason).toBe('INITIAL_STOCK');
    expect(tx.changeAmount.toString()).toBe('750');
  });

  test('baslangic stogu 0 ise hic StockTransaction olusmaz', async () => {
    const token = await loginAs(Role.ADMIN, '3333');

    const res = await request(app)
      .post('/ingredients')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Yeni Malzeme (henuz stoksuz)', unit: 'g', stockQuantity: 0 });

    const tx = await prisma.stockTransaction.findFirst({ where: { ingredientId: res.body.ingredient.id } });
    expect(tx).toBeNull();
  });

  test('BARISTA 403 alir', async () => {
    const token = await loginAs(Role.BARISTA, '4444');

    const res = await request(app)
      .post('/ingredients')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Test', unit: 'g', stockQuantity: 100 });

    expect(res.status).toBe(403);
  });

  test('negatif stockQuantity ile 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '5555');

    const res = await request(app)
      .post('/ingredients')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Test', unit: 'g', stockQuantity: -10 });

    expect(res.status).toBe(400);
  });

  test('ayni isimde malzeme varsa 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '6666');
    await createIngredient({ name: 'Ayni Isim', unit: 'g', stockQuantity: 10 });

    const res = await request(app)
      .post('/ingredients')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ayni Isim', unit: 'ml', stockQuantity: 20 });

    expect(res.status).toBe(400);
  });

  test('token olmadan 401 doner', async () => {
    const res = await request(app).post('/ingredients').send({ name: 'Test', unit: 'g', stockQuantity: 10 });
    expect(res.status).toBe(401);
  });
});

describe('GET /ingredients', () => {
  test('isLowStock, stok esigin altindaysa true doner', async () => {
    const { token, ingredient } = await setupStaffAndIngredient(50, 100);

    const res = await request(app).get('/ingredients').set('Authorization', `Bearer ${token}`);

    const found = res.body.ingredients.find((i) => i.id === ingredient.id);
    expect(found.isLowStock).toBe(true);
  });

  test('?lowStockOnly=true sadece dusuk stoklulari doner', async () => {
    const { token } = await setupStaffAndIngredient(50, 100);
    await createIngredient({ name: 'Bol Malzeme', unit: 'g', stockQuantity: 1000, minStockThreshold: 100 });

    const res = await request(app).get('/ingredients?lowStockOnly=true').set('Authorization', `Bearer ${token}`);

    expect(res.body.ingredients).toHaveLength(1);
    expect(res.body.ingredients[0].name).toBe('Krem Peynir');
  });
});

describe('POST /ingredients/:id/stock-adjustments', () => {
  test('RESTOCK stogu artirir ve dogru reason ile loglanir', async () => {
    const { token, ingredient } = await setupStaffAndIngredient(100, 10);

    const res = await request(app)
      .post(`/ingredients/${ingredient.id}/stock-adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ changeAmount: 500, reason: 'RESTOCK' });

    expect(res.status).toBe(201);
    expect(res.body.ingredient.stockQuantity).toBe('600');

    const tx = await prisma.stockTransaction.findFirst({ where: { ingredientId: ingredient.id } });
    expect(tx.reason).toBe('RESTOCK');
    expect(tx.changeAmount.toString()).toBe('500');
  });

  test('WASTE pozitif miktarla gonderilirse 400 doner', async () => {
    const { token, ingredient } = await setupStaffAndIngredient(100, 10);

    const res = await request(app)
      .post(`/ingredients/${ingredient.id}/stock-adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ changeAmount: 50, reason: 'WASTE' });

    expect(res.status).toBe(400);
  });

  test('WASTE stogu asarsa (negatife duserse) 400 doner ve stok degismez', async () => {
    const { token, ingredient } = await setupStaffAndIngredient(100, 10);

    const res = await request(app)
      .post(`/ingredients/${ingredient.id}/stock-adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ changeAmount: -500, reason: 'WASTE' });

    expect(res.status).toBe(400);

    const unchanged = await prisma.ingredient.findUnique({ where: { id: ingredient.id } });
    expect(unchanged.stockQuantity.toString()).toBe('100');
  });

  test('SALE veya CANCELLATION_REVERSAL elle girilemez (400)', async () => {
    const { token, ingredient } = await setupStaffAndIngredient(100, 10);

    const res = await request(app)
      .post(`/ingredients/${ingredient.id}/stock-adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ changeAmount: -10, reason: 'SALE' });

    expect(res.status).toBe(400);
  });
});

describe('PATCH /ingredients/:id', () => {
  test('ADMIN adi, birimi ve esigi guncelleyebilir', async () => {
    const token = await loginAs(Role.ADMIN, '1111');
    const ingredient = await createIngredient({ name: 'Eski Ad', unit: 'g', stockQuantity: 100, minStockThreshold: 10 });

    const res = await request(app)
      .patch(`/ingredients/${ingredient.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Yeni Ad', unit: 'kg', minStockThreshold: 25 });

    expect(res.status).toBe(200);
    expect(res.body.ingredient.name).toBe('Yeni Ad');
    expect(res.body.ingredient.unit).toBe('kg');
    expect(res.body.ingredient.minStockThreshold).toBe('25');
  });

  test('ADMIN costPerUnit guncelleyebilir', async () => {
    const token = await loginAs(Role.ADMIN, '8181');
    const ingredient = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100, minStockThreshold: 10 });

    const res = await request(app)
      .patch(`/ingredients/${ingredient.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ costPerUnit: 0.45 });

    expect(res.status).toBe(200);
    expect(res.body.ingredient.costPerUnit).toBe('0.45');
  });

  test('negatif costPerUnit ile 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '8282');
    const ingredient = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100, minStockThreshold: 10 });

    const res = await request(app)
      .patch(`/ingredients/${ingredient.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ costPerUnit: -1 });

    expect(res.status).toBe(400);
  });

  test('stockQuantity gonderilirse 400 doner (stock-adjustments kullanilmali)', async () => {
    const token = await loginAs(Role.ADMIN, '2222');
    const ingredient = await createIngredient({ name: 'Test', unit: 'g', stockQuantity: 100, minStockThreshold: 10 });

    const res = await request(app)
      .patch(`/ingredients/${ingredient.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ stockQuantity: 999 });

    expect(res.status).toBe(400);

    const unchanged = await prisma.ingredient.findUnique({ where: { id: ingredient.id } });
    expect(unchanged.stockQuantity.toString()).toBe('100');
  });

  test('BARISTA 403 alir', async () => {
    const token = await loginAs(Role.BARISTA, '3333');
    const ingredient = await createIngredient({ name: 'Test', unit: 'g', stockQuantity: 100, minStockThreshold: 10 });

    const res = await request(app)
      .patch(`/ingredients/${ingredient.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ minStockThreshold: 50 });

    expect(res.status).toBe(403);
  });

  test('olmayan malzeme icin 404 doner', async () => {
    const token = await loginAs(Role.ADMIN, '4444');

    const res = await request(app)
      .patch('/ingredients/999999')
      .set('Authorization', `Bearer ${token}`)
      .send({ minStockThreshold: 50 });

    expect(res.status).toBe(404);
  });

  test('bos body ile 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '5555');
    const ingredient = await createIngredient({ name: 'Test', unit: 'g', stockQuantity: 100, minStockThreshold: 10 });

    const res = await request(app)
      .patch(`/ingredients/${ingredient.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(res.status).toBe(400);
  });

  test('negatif minStockThreshold ile 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '6666');
    const ingredient = await createIngredient({ name: 'Test', unit: 'g', stockQuantity: 100, minStockThreshold: 10 });

    const res = await request(app)
      .patch(`/ingredients/${ingredient.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ minStockThreshold: -5 });

    expect(res.status).toBe(400);
  });

  test('baska bir malzemeyle ayni isme guncellenirse 400 doner', async () => {
    const token = await loginAs(Role.ADMIN, '7777');
    await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 100, minStockThreshold: 10 });
    const other = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100, minStockThreshold: 10 });

    const res = await request(app)
      .patch(`/ingredients/${other.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Sut' });

    expect(res.status).toBe(400);
  });
});

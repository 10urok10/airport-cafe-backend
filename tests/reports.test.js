const request = require('supertest');
const { Role, OrderStatus, InvoiceStatus } = require('@prisma/client');
const app = require('../src/app');
const { useCleanDatabase } = require('./helpers/lifecycle');
const {
  createUser,
  createIngredient,
  createProductWithRecipe,
  createVariant,
  createOrderWithInvoice,
} = require('./helpers/fixtures');

useCleanDatabase();

// Kontrolcu (reportController.js) tarihi hep YEREL saat dilimine gore
// isliyor - testte de tutarli olmak icin toISOString() (UTC) yerine ayni
// yerel bicimlendirmeyi kullaniyoruz. Aksi halde saat dilimine gore test
// gece yarisina yakin caliştiginda yanlislikla bir onceki/sonraki gunu
// sorgulayip kararsiz (flaky) sonuc verebilirdi.
function localDateString(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function loginAs(role, pin) {
  const user = await createUser({ name: `Test ${role}`, role, pin });
  const res = await request(app).post('/auth/login').send({ pinCode: pin });
  return { token: res.body.token, user };
}

describe('GET /reports/daily-summary', () => {
  test('hic siparis olmayan gun icin sifir degerler doner', async () => {
    const { token } = await loginAs(Role.ADMIN, '1111');

    const res = await request(app)
      .get('/reports/daily-summary?date=2020-01-01')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.totalOrders).toBe(0);
    expect(res.body.paidOrders).toBe(0);
    expect(res.body.cancelledOrders).toBe(0);
    expect(res.body.revenue.total).toBe('0.00');
    expect(res.body.refunds.total).toBe('0.00');
    expect(res.body.topProducts).toEqual([]);
  });

  test('PAID siparisler ciroya ve odeme yontemi dagilimina dogru sekilde girer', async () => {
    const { token, user } = await loginAs(Role.ADMIN, '2222');
    const today = new Date();

    await createOrderWithInvoice({
      createdById: user.id,
      status: OrderStatus.COMPLETED,
      invoiceStatus: InvoiceStatus.PAID,
      paymentMethod: 'CASH',
      totalAmount: 100,
      createdAt: today,
    });
    await createOrderWithInvoice({
      createdById: user.id,
      status: OrderStatus.COMPLETED,
      invoiceStatus: InvoiceStatus.PAID,
      paymentMethod: 'CARD',
      totalAmount: 50,
      createdAt: today,
    });

    const res = await request(app)
      .get(`/reports/daily-summary?date=${localDateString(today)}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.totalOrders).toBe(2);
    expect(res.body.paidOrders).toBe(2);
    expect(res.body.revenue.total).toBe('150.00');

    const byMethod = Object.fromEntries(res.body.revenue.byPaymentMethod.map((p) => [p.paymentMethod, p]));
    expect(byMethod.CASH).toEqual({ paymentMethod: 'CASH', count: 1, total: '100.00' });
    expect(byMethod.CARD).toEqual({ paymentMethod: 'CARD', count: 1, total: '50.00' });
  });

  test('iptal edilmis (REFUNDED) siparis ciroya degil iade sayacina girer', async () => {
    const { token, user } = await loginAs(Role.ADMIN, '3333');
    const today = new Date();

    await createOrderWithInvoice({
      createdById: user.id,
      status: OrderStatus.CANCELLED,
      invoiceStatus: InvoiceStatus.REFUNDED,
      paymentMethod: 'CASH',
      totalAmount: 75,
      createdAt: today,
    });

    const res = await request(app)
      .get(`/reports/daily-summary?date=${localDateString(today)}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.body.totalOrders).toBe(1);
    expect(res.body.paidOrders).toBe(0);
    expect(res.body.cancelledOrders).toBe(1);
    expect(res.body.revenue.total).toBe('0.00');
    expect(res.body.refunds).toEqual({ count: 1, total: '75.00' });
  });

  test('en cok satan urunler miktara gore azalan siralanir, topN sinirlar', async () => {
    const { token, user } = await loginAs(Role.ADMIN, '4444');
    const today = new Date();
    const latte = await createProductWithRecipe({ name: 'Latte', price: 65 });
    const americano = await createProductWithRecipe({ name: 'Americano', price: 55 });
    const cheesecake = await createProductWithRecipe({ name: 'Cheesecake', price: 90 });

    await createOrderWithInvoice({
      createdById: user.id,
      status: OrderStatus.COMPLETED,
      invoiceStatus: InvoiceStatus.PAID,
      totalAmount: 65 * 5 + 55 * 2 + 90,
      createdAt: today,
      items: [
        { productId: latte.id, quantity: 5, unitPrice: 65 },
        { productId: americano.id, quantity: 2, unitPrice: 55 },
        { productId: cheesecake.id, quantity: 1, unitPrice: 90 },
      ],
    });

    const res = await request(app)
      .get(`/reports/daily-summary?date=${localDateString(today)}&topN=2`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.body.topProducts).toHaveLength(2);
    expect(res.body.topProducts[0]).toMatchObject({ name: 'Latte', quantitySold: 5 });
    expect(res.body.topProducts[1]).toMatchObject({ name: 'Americano', quantitySold: 2 });
  });

  test('farkli gunun siparisi bugunun raporuna dahil olmaz', async () => {
    const { token, user } = await loginAs(Role.ADMIN, '5555');
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    await createOrderWithInvoice({
      createdById: user.id,
      status: OrderStatus.COMPLETED,
      invoiceStatus: InvoiceStatus.PAID,
      totalAmount: 100,
      createdAt: yesterday,
    });

    const res = await request(app)
      .get(`/reports/daily-summary?date=${localDateString(new Date())}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.body.totalOrders).toBe(0);
    expect(res.body.revenue.total).toBe('0.00');
  });

  test('date parametresi verilmezse bugun kullanilir', async () => {
    const { token, user } = await loginAs(Role.ADMIN, '6666');
    await createOrderWithInvoice({
      createdById: user.id,
      status: OrderStatus.COMPLETED,
      invoiceStatus: InvoiceStatus.PAID,
      totalAmount: 42,
      createdAt: new Date(),
    });

    const res = await request(app).get('/reports/daily-summary').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.date).toBe(localDateString(new Date()));
    expect(res.body.revenue.total).toBe('42.00');
  });

  test('gecersiz tarih formatiyla 400 doner', async () => {
    const { token } = await loginAs(Role.ADMIN, '7777');
    const res = await request(app)
      .get('/reports/daily-summary?date=2026-02-30')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  test('personel siparisi (isStaffOrder) ciroya yansimaz, odeme yontemi dagilimina da ayri satir olarak girmez', async () => {
    const { token } = await loginAs(Role.ADMIN, '8000');
    const latte = await createProductWithRecipe({ name: 'Latte', price: 65 });

    // Once normal (ucretli) bir siparis, sonra bir de personel siparisi -
    // gercek POST /orders akisini kullaniyoruz (fixture bypass degil), cunku
    // test edilen davranis (fiyatin 0'a sabitlenmesi) orderController'in
    // kendisinde - fixture bunu atlar.
    await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, quantity: 1 }] });
    await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', isStaffOrder: true, items: [{ productId: latte.id, quantity: 1 }] });

    const res = await request(app)
      .get(`/reports/daily-summary?date=${localDateString(new Date())}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.body.totalOrders).toBe(2);
    expect(res.body.paidOrders).toBe(2); // ikisi de PAID/COMPLETED sayilir
    expect(res.body.revenue.total).toBe('65.00'); // personel siparisi eklemez

    const byMethod = Object.fromEntries(res.body.revenue.byPaymentMethod.map((p) => [p.paymentMethod, p]));
    expect(Object.keys(byMethod)).toEqual(['CASH']); // ayri bir "personel" satiri yok
    expect(byMethod.CASH).toEqual({ paymentMethod: 'CASH', count: 2, total: '65.00' });
  });

  test('BARISTA 403 alir', async () => {
    const { token } = await loginAs(Role.BARISTA, '8888');
    const res = await request(app).get('/reports/daily-summary').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  test('token olmadan 401 doner', async () => {
    const res = await request(app).get('/reports/daily-summary');
    expect(res.status).toBe(401);
  });
});

describe('GET /reports/product-margins', () => {
  test('maliyet, kar ve marj yuzdesi BOM uzerinden dogru hesaplanir', async () => {
    const { token } = await loginAs(Role.ADMIN, '9001');
    const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100, costPerUnit: 0.4 });
    const milk = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500, costPerUnit: 0.025 });
    // Maliyet: 18*0.4 + 200*0.025 = 7.2 + 5 = 12.20
    await createProductWithRecipe({
      name: 'Latte',
      price: 65,
      recipe: [
        { ingredientId: coffee.id, usageAmount: 18 },
        { ingredientId: milk.id, usageAmount: 200 },
      ],
    });

    const res = await request(app).get('/reports/product-margins').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const latte = res.body.products.find((p) => p.name === 'Latte');
    expect(latte.cost).toBe('12.20');
    expect(latte.margin).toBe('52.80'); // 65 - 12.20
    expect(latte.marginPercent).toBe('81.23'); // 52.80/65*100
    expect(latte.costDataComplete).toBe(true);
    expect(latte.costBreakdown).toHaveLength(2);
  });

  test('recetesi olmayan urun icin maliyet 0, costDataComplete false doner', async () => {
    const { token } = await loginAs(Role.ADMIN, '9002');
    await createProductWithRecipe({ name: 'Receteszi Urun', price: 40 });

    const res = await request(app).get('/reports/product-margins').set('Authorization', `Bearer ${token}`);

    const product = res.body.products.find((p) => p.name === 'Receteszi Urun');
    expect(product.cost).toBe('0.00');
    expect(product.margin).toBe('40.00');
    expect(product.costDataComplete).toBe(false);
  });

  test('costPerUnit hic girilmemis (0) bir malzeme varsa costDataComplete false doner', async () => {
    const { token } = await loginAs(Role.ADMIN, '9003');
    const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100, costPerUnit: 0.4 });
    const unpricedMilk = await createIngredient({ name: 'Sut', unit: 'ml', stockQuantity: 500 }); // costPerUnit varsayilan 0
    await createProductWithRecipe({
      name: 'Latte',
      price: 65,
      recipe: [
        { ingredientId: coffee.id, usageAmount: 18 },
        { ingredientId: unpricedMilk.id, usageAmount: 200 },
      ],
    });

    const res = await request(app).get('/reports/product-margins').set('Authorization', `Bearer ${token}`);

    const latte = res.body.products.find((p) => p.name === 'Latte');
    expect(latte.costDataComplete).toBe(false);
  });

  test('boyu olan urun tek satir yerine her boy icin ayri, kendi fiyati/maliyetiyle satir uretir', async () => {
    const { token: adminToken } = await loginAs(Role.ADMIN, '9006');
    const coffee = await createIngredient({ name: 'Kahve', unit: 'g', stockQuantity: 100, costPerUnit: 0.4 });
    const americano = await createProductWithRecipe({ name: 'Americano', price: 55 }); // urunun kendi recetesi bos
    await createVariant({
      productId: americano.id,
      name: 'Orta',
      price: 55,
      recipe: [{ ingredientId: coffee.id, usageAmount: 18 }],
    });
    await createVariant({
      productId: americano.id,
      name: 'Buyuk',
      price: 75,
      recipe: [{ ingredientId: coffee.id, usageAmount: 25 }],
    });

    const res = await request(app).get('/reports/product-margins').set('Authorization', `Bearer ${adminToken}`);

    const rows = res.body.products.filter((p) => p.name.startsWith('Americano'));
    expect(rows).toHaveLength(2); // bare "Americano" satiri yok, sadece 2 boy
    expect(rows.map((r) => r.name)).toEqual(['Americano (Orta)', 'Americano (Buyuk)']);

    const orta = rows.find((r) => r.name === 'Americano (Orta)');
    expect(orta.price).toBe('55.00');
    expect(orta.cost).toBe('7.20'); // 18 * 0.4
    expect(orta.costDataComplete).toBe(true);

    const buyuk = rows.find((r) => r.name === 'Americano (Buyuk)');
    expect(buyuk.price).toBe('75.00');
    expect(buyuk.cost).toBe('10.00'); // 25 * 0.4
  });

  test('boyu olmayan urun eskisi gibi tek satir olarak kalir', async () => {
    const { token } = await loginAs(Role.ADMIN, '9007');
    await createProductWithRecipe({ name: 'Filtre Kahve', price: 45 });

    const res = await request(app).get('/reports/product-margins').set('Authorization', `Bearer ${token}`);

    const rows = res.body.products.filter((p) => p.name.startsWith('Filtre Kahve'));
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Filtre Kahve');
    expect(rows[0].variantId).toBeNull();
  });

  test('varsayilan olarak sadece aktif urunler listelenir', async () => {
    const { token } = await loginAs(Role.ADMIN, '9004');
    await createProductWithRecipe({ name: 'Pasif Urun', price: 30, isActive: false });

    const res = await request(app).get('/reports/product-margins').set('Authorization', `Bearer ${token}`);

    expect(res.body.products.map((p) => p.name)).not.toContain('Pasif Urun');
  });

  test('BARISTA 403 alir', async () => {
    const { token } = await loginAs(Role.BARISTA, '9005');
    const res = await request(app).get('/reports/product-margins').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  test('token olmadan 401 doner', async () => {
    const res = await request(app).get('/reports/product-margins');
    expect(res.status).toBe(401);
  });
});

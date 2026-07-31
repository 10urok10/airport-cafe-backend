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

// Her testten once ayni temel kurulumu (barista + kahve + sut + latte
// recetesi) tekrar kurmamak icin ortak bir yardimci fonksiyon.
async function setupCafe() {
  const barista = await createUser({ name: 'Barista', role: Role.BARISTA, pin: '2222' });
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

  return { barista, coffee, milk, latte, token };
}

describe('POST /orders', () => {
  test('gecerli siparis 201 doner, fatura tutari dogru hesaplanir, stok duser', async () => {
    const { coffee, milk, latte, token } = await setupCafe();

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, quantity: 2 }] });

    expect(res.status).toBe(201);
    expect(res.body.order.invoice.totalAmount).toBe('130'); // 65 * 2

    const updatedCoffee = await prisma.ingredient.findUnique({ where: { id: coffee.id } });
    const updatedMilk = await prisma.ingredient.findUnique({ where: { id: milk.id } });
    expect(updatedCoffee.stockQuantity.toString()).toBe('64'); // 100 - 18*2
    expect(updatedMilk.stockQuantity.toString()).toBe('100'); // 500 - 200*2
  });

  test('Bearer token olmadan 401 doner', async () => {
    const { latte } = await setupCafe();

    const res = await request(app)
      .post('/orders')
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, quantity: 1 }] });

    expect(res.status).toBe(401);
  });

  test('yetersiz stokta 400 doner ve HICBIR SEY veritabanina yazilmaz (rollback)', async () => {
    const { coffee, latte, token } = await setupCafe();

    // 18g * 100 adet = 1800g gerekir, ama stokta sadece 100g var.
    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, quantity: 100 }] });

    expect(res.status).toBe(400);

    const orderCount = await prisma.order.count();
    expect(orderCount).toBe(0);

    const stillCoffee = await prisma.ingredient.findUnique({ where: { id: coffee.id } });
    expect(stillCoffee.stockQuantity.toString()).toBe('100'); // hic degismedi
  });

  test('ayni idempotencyKey ile ikinci istek yeni siparis olusturmaz, stogu ikinci kez dusurmez', async () => {
    const { coffee, latte, token } = await setupCafe();
    const payload = {
      paymentMethod: 'CASH',
      idempotencyKey: 'test-key-abc',
      items: [{ productId: latte.id, quantity: 1 }],
    };

    const first = await request(app).post('/orders').set('Authorization', `Bearer ${token}`).send(payload);
    const second = await request(app).post('/orders').set('Authorization', `Bearer ${token}`).send(payload);

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.replayed).toBe(true);
    expect(second.body.order.id).toBe(first.body.order.id);

    expect(await prisma.order.count()).toBe(1);

    const updatedCoffee = await prisma.ingredient.findUnique({ where: { id: coffee.id } });
    expect(updatedCoffee.stockQuantity.toString()).toBe('82'); // 100 - 18, sadece BIR kez
  });

  test('pasif (isActive=false) urune siparis verilemez', async () => {
    const { token, coffee, milk } = await setupCafe();
    const inactiveProduct = await createProductWithRecipe({
      name: 'Kaldirilan Urun',
      price: 40,
      isActive: false,
      recipe: [{ ingredientId: coffee.id, usageAmount: 5 }, { ingredientId: milk.id, usageAmount: 5 }],
    });

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: inactiveProduct.id, quantity: 1 }] });

    expect(res.status).toBe(400);
  });

  test('siparisi olusturan kisi token uzerinden belirlenir, body ile degistirilemez', async () => {
    const { barista, latte, token } = await setupCafe();
    const someoneElseId = barista.id + 999; // var olmayan/baska bir kullanici

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        paymentMethod: 'CASH',
        createdById: someoneElseId, // gonderilse bile yok sayilmali
        items: [{ productId: latte.id, quantity: 1 }],
      });

    expect(res.status).toBe(201);
    expect(res.body.order.createdById).toBe(barista.id);
  });
});

describe('POST /orders - isStaffOrder', () => {
  test('isStaffOrder:true ile fiyat 0 olur, siparis dogrudan COMPLETED olusturulur, stok yine duser', async () => {
    const { coffee, milk, latte, token } = await setupCafe();

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', isStaffOrder: true, items: [{ productId: latte.id, quantity: 1 }] });

    expect(res.status).toBe(201);
    expect(res.body.order.status).toBe('COMPLETED');
    expect(res.body.order.items[0].unitPrice).toBe('0');
    expect(res.body.order.invoice.totalAmount).toBe('0');

    const updatedCoffee = await prisma.ingredient.findUnique({ where: { id: coffee.id } });
    const updatedMilk = await prisma.ingredient.findUnique({ where: { id: milk.id } });
    expect(updatedCoffee.stockQuantity.toString()).toBe('82'); // 100 - 18, fiyattan bagimsiz duser
    expect(updatedMilk.stockQuantity.toString()).toBe('300'); // 500 - 200
  });

  test('isStaffOrder gonderilmezse (varsayilan false) siparis normal sekilde PENDING baslar', async () => {
    const { latte, token } = await setupCafe();

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, quantity: 1 }] });

    expect(res.body.order.status).toBe('PENDING');
    expect(res.body.order.items[0].unitPrice).toBe('65');
  });

  test('personel siparisi mutfak kuyrugunda (PENDING/PREPARING) gorunmez, Son Tamamlananlar\'da gorunur', async () => {
    const { latte, token } = await setupCafe();

    const staffOrder = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', isStaffOrder: true, items: [{ productId: latte.id, quantity: 1 }] });

    const pending = await request(app).get('/orders?status=PENDING').set('Authorization', `Bearer ${token}`);
    const preparing = await request(app).get('/orders?status=PREPARING').set('Authorization', `Bearer ${token}`);
    const completed = await request(app).get('/orders?status=COMPLETED').set('Authorization', `Bearer ${token}`);

    expect(pending.body.orders.map((o) => o.id)).not.toContain(staffOrder.body.order.id);
    expect(preparing.body.orders.map((o) => o.id)).not.toContain(staffOrder.body.order.id);
    expect(completed.body.orders.map((o) => o.id)).toContain(staffOrder.body.order.id);
  });

  test('isStaffOrder boolean degilse 400 doner', async () => {
    const { latte, token } = await setupCafe();

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', isStaffOrder: 'evet', items: [{ productId: latte.id, quantity: 1 }] });

    expect(res.status).toBe(400);
  });

  test('yetersiz stokta personel siparisi de 400 doner, hicbir sey yazilmaz', async () => {
    const { coffee, latte, token } = await setupCafe();

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', isStaffOrder: true, items: [{ productId: latte.id, quantity: 100 }] });

    expect(res.status).toBe(400);
    expect(await prisma.order.count()).toBe(0);

    const stillCoffee = await prisma.ingredient.findUnique({ where: { id: coffee.id } });
    expect(stillCoffee.stockQuantity.toString()).toBe('100');
  });
});

describe('POST /orders - urun varyantlari (boy secenekleri)', () => {
  test('variantId verilirse fiyat ve stok dususu urunun degil varyantin kendi degerlerinden hesaplanir', async () => {
    const { coffee, latte, token } = await setupCafe();
    const buyuk = await createVariant({
      productId: latte.id,
      name: 'Buyuk',
      price: 85,
      recipe: [{ ingredientId: coffee.id, usageAmount: 30 }], // urunun kendi recetesi 18g'di
    });

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, variantId: buyuk.id, quantity: 1 }] });

    expect(res.status).toBe(201);
    expect(res.body.order.items[0].unitPrice).toBe('85'); // urunun 65'i degil
    expect(res.body.order.items[0].variant.name).toBe('Buyuk');
    expect(res.body.order.invoice.totalAmount).toBe('85');

    const updatedCoffee = await prisma.ingredient.findUnique({ where: { id: coffee.id } });
    expect(updatedCoffee.stockQuantity.toString()).toBe('70'); // 100 - 30 (varyantin BOM'u, urunun 18'i degil)
  });

  test('variantId verilmezse eskisi gibi urunun kendi fiyati ve recetesi kullanilir', async () => {
    const { coffee, latte, token } = await setupCafe();
    await createVariant({
      productId: latte.id,
      name: 'Buyuk',
      price: 85,
      recipe: [{ ingredientId: coffee.id, usageAmount: 30 }],
    });

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, quantity: 1 }] });

    expect(res.body.order.items[0].unitPrice).toBe('65');
    expect(res.body.order.items[0].variantId).toBeNull();

    const updatedCoffee = await prisma.ingredient.findUnique({ where: { id: coffee.id } });
    expect(updatedCoffee.stockQuantity.toString()).toBe('82'); // 100 - 18
  });

  test('varyantli siparis iptal edilince stok varyantin kendi BOM\'una gore geri eklenir', async () => {
    const { coffee, latte, token } = await setupCafe();
    const buyuk = await createVariant({
      productId: latte.id,
      name: 'Buyuk',
      price: 85,
      recipe: [{ ingredientId: coffee.id, usageAmount: 30 }],
    });

    const created = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, variantId: buyuk.id, quantity: 1 }] });

    await request(app)
      .patch(`/orders/${created.body.order.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'CANCELLED' });

    const updatedCoffee = await prisma.ingredient.findUnique({ where: { id: coffee.id } });
    expect(updatedCoffee.stockQuantity.toString()).toBe('100'); // tamamen geri geldi
  });

  test('variantId baska bir urune aitse 400 doner', async () => {
    const { latte, token } = await setupCafe();
    const otherProduct = await createProductWithRecipe({ name: 'Cheesecake', price: 90 });
    const variantOfOther = await createVariant({ productId: otherProduct.id, name: 'Buyuk Dilim', price: 100 });

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, variantId: variantOfOther.id, quantity: 1 }] });

    expect(res.status).toBe(400);
  });

  test('olmayan variantId ile 400 doner', async () => {
    const { latte, token } = await setupCafe();

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, variantId: 999999, quantity: 1 }] });

    expect(res.status).toBe(400);
  });

  test('variantId sayi degilse 400 doner', async () => {
    const { latte, token } = await setupCafe();

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, variantId: 'buyuk', quantity: 1 }] });

    expect(res.status).toBe(400);
  });
});

describe('POST /orders - modifier\'lar (ekstralar)', () => {
  test('secilen modifier fiyatlari urun/varyant fiyatina eklenir, malzemeleri de eklenir', async () => {
    const { coffee, milk, latte, token } = await setupCafe();
    const extraShot = await createModifier({
      productId: latte.id,
      name: 'Ekstra Shot',
      priceDelta: 10,
      recipe: [{ ingredientId: coffee.id, usageAmount: 18 }],
    });
    const oatMilk = await createModifier({ productId: latte.id, name: 'Yulaf Sutu', priceDelta: 5 }); // malzeme etkisi yok, sadece fiyat

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        paymentMethod: 'CASH',
        items: [{ productId: latte.id, modifierIds: [extraShot.id, oatMilk.id], quantity: 1 }],
      });

    expect(res.status).toBe(201);
    expect(res.body.order.items[0].unitPrice).toBe('80'); // 65 + 10 + 5
    expect(res.body.order.invoice.totalAmount).toBe('80');
    const modifierNames = res.body.order.items[0].modifiers.map((m) => m.modifier.name).sort();
    expect(modifierNames).toEqual(['Ekstra Shot', 'Yulaf Sutu']);

    const updatedCoffee = await prisma.ingredient.findUnique({ where: { id: coffee.id } });
    const updatedMilk = await prisma.ingredient.findUnique({ where: { id: milk.id } });
    expect(updatedCoffee.stockQuantity.toString()).toBe('64'); // 100 - 18 (urun) - 18 (ekstra shot)
    expect(updatedMilk.stockQuantity.toString()).toBe('300'); // 500 - 200, oat milk'in malzeme etkisi yok
  });

  test('modifierIds verilmezse eskisi gibi davranir (geriye donuk uyumluluk)', async () => {
    const { latte, token } = await setupCafe();
    await createModifier({ productId: latte.id, name: 'Ekstra Shot', priceDelta: 10 });

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, quantity: 1 }] });

    expect(res.body.order.items[0].unitPrice).toBe('65');
    expect(res.body.order.items[0].modifiers).toEqual([]);
  });

  test('boy VE modifier ayni anda secilebilir, fiyatlar ustuste eklenir', async () => {
    const { coffee, latte, token } = await setupCafe();
    const buyuk = await createVariant({ productId: latte.id, name: 'Buyuk', price: 85 });
    const extraShot = await createModifier({
      productId: latte.id,
      name: 'Ekstra Shot',
      priceDelta: 10,
      recipe: [{ ingredientId: coffee.id, usageAmount: 18 }],
    });

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        paymentMethod: 'CASH',
        items: [{ productId: latte.id, variantId: buyuk.id, modifierIds: [extraShot.id], quantity: 1 }],
      });

    expect(res.body.order.items[0].unitPrice).toBe('95'); // 85 (Buyuk) + 10 (Ekstra Shot)
  });

  test('modifier iceren siparis iptal edilince malzemesi de geri eklenir', async () => {
    const { coffee, latte, token } = await setupCafe();
    const extraShot = await createModifier({
      productId: latte.id,
      name: 'Ekstra Shot',
      priceDelta: 10,
      recipe: [{ ingredientId: coffee.id, usageAmount: 18 }],
    });

    const created = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, modifierIds: [extraShot.id], quantity: 1 }] });

    await request(app)
      .patch(`/orders/${created.body.order.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'CANCELLED' });

    const updatedCoffee = await prisma.ingredient.findUnique({ where: { id: coffee.id } });
    expect(updatedCoffee.stockQuantity.toString()).toBe('100'); // tamamen geri geldi
  });

  test('baska urunun modifierId\'si verilirse 400 doner', async () => {
    const { latte, token } = await setupCafe();
    const otherProduct = await createProductWithRecipe({ name: 'Cheesecake', price: 90 });
    const modifierOfOther = await createModifier({ productId: otherProduct.id, name: 'Ekstra Krema', priceDelta: 8 });

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, modifierIds: [modifierOfOther.id], quantity: 1 }] });

    expect(res.status).toBe(400);
  });

  test('olmayan modifierId ile 400 doner', async () => {
    const { latte, token } = await setupCafe();

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, modifierIds: [999999], quantity: 1 }] });

    expect(res.status).toBe(400);
  });

  test('modifierIds dizi degilse 400 doner', async () => {
    const { latte, token } = await setupCafe();

    const res = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH', items: [{ productId: latte.id, modifierIds: 'ekstra-shot', quantity: 1 }] });

    expect(res.status).toBe(400);
  });
});

describe('GET /orders', () => {
  test('siparisleri en yeniden eskiye siralar', async () => {
    const { latte, token } = await setupCafe();
    const first = await request(app).post('/orders').set('Authorization', `Bearer ${token}`).send({ paymentMethod: 'CASH', items: [{ productId: latte.id, quantity: 1 }] });
    const second = await request(app).post('/orders').set('Authorization', `Bearer ${token}`).send({ paymentMethod: 'CASH', items: [{ productId: latte.id, quantity: 1 }] });

    const res = await request(app).get('/orders').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.orders).toHaveLength(2);
    expect(res.body.orders[0].id).toBe(second.body.order.id); // en son olusturulan once gelir
    expect(res.body.orders[1].id).toBe(first.body.order.id);
  });

  test('status filtresi dogru calisir', async () => {
    const { latte, token } = await setupCafe();
    const created = await request(app).post('/orders').set('Authorization', `Bearer ${token}`).send({ paymentMethod: 'CASH', items: [{ productId: latte.id, quantity: 1 }] });
    await request(app).patch(`/orders/${created.body.order.id}/status`).set('Authorization', `Bearer ${token}`).send({ status: 'PREPARING' });

    const preparing = await request(app).get('/orders?status=PREPARING').set('Authorization', `Bearer ${token}`);
    expect(preparing.body.orders).toHaveLength(1);

    const completed = await request(app).get('/orders?status=COMPLETED').set('Authorization', `Bearer ${token}`);
    expect(completed.body.orders).toHaveLength(0);
  });

  test('gecersiz status filtresi 400 doner', async () => {
    const { token } = await setupCafe();
    const res = await request(app).get('/orders?status=FOO').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  test('take parametresi sonuc sayisini sinirlar, total gercek sayiyi verir', async () => {
    const { latte, milk, token } = await setupCafe();
    // setupCafe() sadece 500ml sut ile kuruyor (500/200=2 siparise yeter).
    // 3 basarili siparis icin stogu once yeterli seviyeye cikariyoruz.
    await request(app)
      .post(`/ingredients/${milk.id}/stock-adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ changeAmount: 1000, reason: 'RESTOCK' });

    for (let i = 1; i <= 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await request(app).post('/orders').set('Authorization', `Bearer ${token}`).send({ paymentMethod: 'CASH', items: [{ productId: latte.id, quantity: 1 }] });
    }

    const res = await request(app).get('/orders?take=2').set('Authorization', `Bearer ${token}`);

    expect(res.body.orders).toHaveLength(2);
    expect(res.body.total).toBe(3);
  });

  test('token olmadan 401 doner', async () => {
    const res = await request(app).get('/orders');
    expect(res.status).toBe(401);
  });
});

describe('GET /orders/:id', () => {
  test('var olan siparisi doner', async () => {
    const { latte, token } = await setupCafe();
    const created = await request(app).post('/orders').set('Authorization', `Bearer ${token}`).send({ paymentMethod: 'CASH', items: [{ productId: latte.id, quantity: 1 }] });

    const res = await request(app).get(`/orders/${created.body.order.id}`).set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.order.id).toBe(created.body.order.id);
  });

  test('olmayan siparis icin 404 doner', async () => {
    const { token } = await setupCafe();
    const res = await request(app).get('/orders/999999').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });
});

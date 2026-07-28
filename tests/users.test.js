const request = require('supertest');
const { Role } = require('@prisma/client');
const app = require('../src/app');
const { useCleanDatabase } = require('./helpers/lifecycle');
const { createUser } = require('./helpers/fixtures');

useCleanDatabase();

async function loginAsAdmin() {
  await createUser({ name: 'Admin', role: Role.ADMIN, pin: '9999' });
  const res = await request(app).post('/auth/login').send({ pinCode: '9999' });
  return res.body.token;
}

describe('POST /users', () => {
  test('ADMIN yeni personel olusturabilir, cevapta pinCode hic donmez', async () => {
    const token = await loginAsAdmin();

    const res = await request(app)
      .post('/users')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Yeni Barista', role: 'BARISTA', pinCode: '4321' });

    expect(res.status).toBe(201);
    expect(res.body.user.name).toBe('Yeni Barista');
    expect(res.body.user.pinCode).toBeUndefined();

    // Yeni PIN gercekten calisiyor mu?
    const loginRes = await request(app).post('/auth/login').send({ pinCode: '4321' });
    expect(loginRes.status).toBe(200);
  });

  test('BARISTA personel olusturamaz (403)', async () => {
    await createUser({ name: 'Baska Barista', role: Role.BARISTA, pin: '1111' });
    const loginRes = await request(app).post('/auth/login').send({ pinCode: '1111' });

    const res = await request(app)
      .post('/users')
      .set('Authorization', `Bearer ${loginRes.body.token}`)
      .send({ name: 'Yeni Barista', role: 'BARISTA', pinCode: '4321' });

    expect(res.status).toBe(403);
  });

  test('gecersiz role ile 400 doner', async () => {
    const token = await loginAsAdmin();
    const res = await request(app)
      .post('/users')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Test', role: 'MANAGER', pinCode: '1234' });
    expect(res.status).toBe(400);
  });

  test('ayni isimde personel varsa 400 doner', async () => {
    const token = await loginAsAdmin();
    await request(app)
      .post('/users')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ayni Isim', role: 'BARISTA', pinCode: '1111' });

    const res = await request(app)
      .post('/users')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ayni Isim', role: 'ADMIN', pinCode: '2222' });

    expect(res.status).toBe(400);
  });
});

describe('PATCH /users/:id', () => {
  test('ADMIN bir personeli pasife alabilir, o kisi artik giris yapamaz', async () => {
    const token = await loginAsAdmin();
    const staff = await createUser({ name: 'Ayrilan Personel', role: Role.BARISTA, pin: '5555' });

    const res = await request(app)
      .patch(`/users/${staff.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ isActive: false });

    expect(res.status).toBe(200);
    expect(res.body.user.isActive).toBe(false);

    const loginRes = await request(app).post('/auth/login').send({ pinCode: '5555' });
    expect(loginRes.status).toBe(401);
  });

  test('olmayan kullanici icin 404 doner', async () => {
    const token = await loginAsAdmin();
    const res = await request(app)
      .patch('/users/999999')
      .set('Authorization', `Bearer ${token}`)
      .send({ isActive: false });
    expect(res.status).toBe(404);
  });

  test('bos body ile 400 doner', async () => {
    const token = await loginAsAdmin();
    const staff = await createUser({ name: 'Test', role: Role.BARISTA, pin: '6666' });
    const res = await request(app).patch(`/users/${staff.id}`).set('Authorization', `Bearer ${token}`).send({});
    expect(res.status).toBe(400);
  });
});

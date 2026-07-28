const request = require('supertest');
const { Role } = require('@prisma/client');
const app = require('../src/app');
const { useCleanDatabase } = require('./helpers/lifecycle');
const { createUser } = require('./helpers/fixtures');

useCleanDatabase();

async function loginAs(role, pin) {
  await createUser({ name: `Test ${role}`, role, pin });
  const res = await request(app).post('/auth/login').send({ pinCode: pin });
  return res.body.token;
}

describe('POST /products - requireRole(ADMIN)', () => {
  test('BARISTA 403 alir', async () => {
    const token = await loginAs(Role.BARISTA, '2222');

    const res = await request(app)
      .post('/products')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Yeni Urun', price: 30, category: 'Test' });

    expect(res.status).toBe(403);
  });

  test('ADMIN 201 alir', async () => {
    const token = await loginAs(Role.ADMIN, '3333');

    const res = await request(app)
      .post('/products')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Yeni Urun', price: 30, category: 'Test' });

    expect(res.status).toBe(201);
    expect(res.body.product.name).toBe('Yeni Urun');
  });

  test('token olmadan 401 alir (403 degil - once kimlik dogrulama)', async () => {
    const res = await request(app)
      .post('/products')
      .send({ name: 'Yeni Urun', price: 30, category: 'Test' });

    expect(res.status).toBe(401);
  });
});

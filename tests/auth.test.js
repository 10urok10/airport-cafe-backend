const request = require('supertest');
const { Role } = require('@prisma/client');
const app = require('../src/app');
const { useCleanDatabase } = require('./helpers/lifecycle');
const { createUser } = require('./helpers/fixtures');

useCleanDatabase();

describe('POST /auth/login', () => {
  test('dogru PIN ile 200 ve JWT token doner', async () => {
    await createUser({ name: 'Test Admin', role: Role.ADMIN, pin: '1234' });

    const res = await request(app).post('/auth/login').send({ pinCode: '1234' });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({ name: 'Test Admin', role: 'ADMIN' });
  });

  test('yanlis PIN ile 401 doner', async () => {
    await createUser({ name: 'Test Admin', role: Role.ADMIN, pin: '1234' });

    const res = await request(app).post('/auth/login').send({ pinCode: '9999' });

    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
  });

  test('pinCode gonderilmezse 400 doner', async () => {
    const res = await request(app).post('/auth/login').send({});
    expect(res.status).toBe(400);
  });

  test('pasif (isActive=false) kullanici dogru PIN ile bile giris yapamaz', async () => {
    await createUser({ name: 'Eski Personel', role: Role.BARISTA, pin: '5555', isActive: false });

    const res = await request(app).post('/auth/login').send({ pinCode: '5555' });

    expect(res.status).toBe(401);
  });
});

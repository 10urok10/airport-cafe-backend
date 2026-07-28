const request = require('supertest');
const app = require('../src/app');
const { useCleanDatabase } = require('./helpers/lifecycle');

useCleanDatabase();

describe('Genel hata yonetimi', () => {
  test('bozuk JSON govdesi 400 doner (500 degil)', async () => {
    const res = await request(app)
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send('{bozuk json');

    expect(res.status).toBe(400);
  });

  test('tanimsiz route icin 404 doner', async () => {
    const res = await request(app).get('/boyle-bir-route-yok');
    expect(res.status).toBe(404);
  });

  test('/health veritabani baglantisini dogrular', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.database).toBe('connected');
  });
});

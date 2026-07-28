const prisma = require('../../src/lib/prisma');
const { resetDatabase } = require('./db');

// Her test dosyasinin basinda cagirilir. Her testten once veritabanini
// temizler; tum testler bittikten sonra Prisma baglanti havuzunu kapatir
// (kapatilmazsa jest process'i sonlandiramaz, "did not exit" uyarisi verir).
function useCleanDatabase() {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });
}

module.exports = { useCleanDatabase };

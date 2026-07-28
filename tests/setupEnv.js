// Her test dosyasi calismaya baslamadan ONCE, jest tarafindan otomatik
// calistirilir (jest.config.js -> setupFiles). Boylece test dosyasi
// '../src/app' import ettiginde (ki bu da '../src/lib/prisma'yi tetikler),
// process.env.DATABASE_URL zaten test veritabanini gosteriyor olur.
require('dotenv').config({ path: '.env.test' });

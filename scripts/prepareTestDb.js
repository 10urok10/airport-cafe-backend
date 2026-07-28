// npm test calistirilmadan once (pretest) otomatik calisir. Test
// veritabanina, schema.prisma'daki migration gecmisini uygular - boylece
// testler her zaman guncel tablo yapisina karsi calisir.
require('dotenv').config({ path: '.env.test' });
const { execSync } = require('child_process');

execSync('npx prisma migrate deploy', { stdio: 'inherit', env: process.env });

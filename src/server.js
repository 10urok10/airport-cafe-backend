require('dotenv').config();

// Fail-fast: gerekli bir ortam degiskeni eksikse, sunucu ilk istekte degil,
// hemen ACILIRKEN patlamali. Aksi halde eksik JWT_SECRET gibi bir hata,
// sadece o degiskene ihtiyac duyan ilk istekte (orn. ilk login) ortaya
// cikar - bu, production'da fark edilmesi cok daha zor bir hata sinifidir.
const REQUIRED_ENV_VARS = ['DATABASE_URL', 'JWT_SECRET'];
const missingEnvVars = REQUIRED_ENV_VARS.filter((key) => !process.env[key]);
if (missingEnvVars.length > 0) {
  console.error(`Eksik ortam degiskenleri: ${missingEnvVars.join(', ')}. .env dosyasini kontrol edin.`);
  process.exit(1);
}

const app = require('./app');

const port = process.env.PORT || 3000;

const server = app.listen(port, () => {
  console.log(`Airport Cafe backend calisiyor: http://localhost:${port}`);
});

// Node'un varsayilan keepAliveTimeout'u (5sn) localtunnel gibi baglantiyi
// havuzlayan proxy'lerin soketini erken kapatip crash'e sebep oluyordu.
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

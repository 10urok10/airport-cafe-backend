const { Prisma } = require('@prisma/client');
const AppError = require('../utils/AppError');

// 4 parametreli fonksiyon imzasi (err, req, res, next), Express'e bunun
// bir hata yakalama middleware'i oldugunu soyler. Express, throw edilen
// veya next(err) ile iletilen her hatayi buraya yonlendirir.
function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ error: err.message });
  }

  // express.json() gecersiz (bozuk) bir JSON govdesiyle karsilastiginda bu
  // sekle sahip bir hata firlatir. Bu istemci hatasi oldugu icin 400 donmeli,
  // 500 degil - asagidaki genel "beklenmeyen hata" dalina dusmesini onluyoruz.
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Gecersiz JSON govdesi.' });
  }

  // Genel guvenlik agi: her endpoint'te tek tek dusunup engelleyemeyecegimiz
  // (orn. asiri buyuk sayi, yanlis tip) bir girdi Prisma katmanina kadar
  // sizarsa, bu 3 hata sinifindan biriyle patlar. Bunlar HER ZAMAN istemci
  // hatasidir (sunucu/DB'nin kendi hatasi degil) - 500 yerine 400 donuyoruz.
  // Ayrintiyi (SQL/sema bilgisi icerebilir) sadece sunucu logunda tutuyoruz,
  // istemciye jenerik bir mesaj donuyoruz.
  if (
    err instanceof Prisma.PrismaClientValidationError ||
    err instanceof Prisma.PrismaClientKnownRequestError ||
    err instanceof Prisma.PrismaClientUnknownRequestError
  ) {
    console.error('Yakalanmamis Prisma hatasi (istemciye 400 donuluyor):', err.message);
    return res.status(400).json({ error: 'Gecersiz istek verisi.' });
  }

  console.error('Beklenmeyen hata:', err);
  return res.status(500).json({ error: 'Sunucuda beklenmeyen bir hata olustu.' });
}

function notFoundHandler(req, res) {
  res.status(404).json({ error: `Route bulunamadi: ${req.method} ${req.originalUrl}` });
}

module.exports = { errorHandler, notFoundHandler };

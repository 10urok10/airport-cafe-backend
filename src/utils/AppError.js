// Bilerek firlattigimiz, "beklenen" is mantigi hatalari icin kullanilir.
// Ornek: yetersiz stok, bulunamayan urun, gecersiz istek gibi durumlar
// programlama hatasi degildir, kullaniciya anlamli bir mesajla donmemiz gerekir.
class AppError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = true;
  }
}

module.exports = AppError;

// Express 4, async fonksiyon icinde reddedilen (rejected) Promise'leri
// otomatik yakalamaz. Bu sarmalayici, controller fonksiyonunu calistirir,
// hata olursa next(err) ile merkezi errorHandler'a iletir.
// Aksi halde hata olustugunda istek hicbir zaman cevap almadan asili kalirdi.
function asyncHandler(fn) {
  return function wrapped(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

module.exports = asyncHandler;

const AppError = require('../utils/AppError');

// Middleware fabrikasi: requireRole('ADMIN') cagrildiginda bir middleware
// FONKSIYONU doner, kendisi calismaz. Donen fonksiyon 'roles' parametresini
// closure ile hatirlar. authMiddleware'den SONRA calistirilmalidir, cunku
// req.user'in zaten doldurulmus olmasina ihtiyac duyar.
function requireRole(...roles) {
  return function (req, res, next) {
    if (!req.user || !roles.includes(req.user.role)) {
      throw new AppError('Bu islem icin yetkiniz yok.', 403);
    }
    next();
  };
}

module.exports = requireRole;

const jwt = require('jsonwebtoken');
const AppError = require('../utils/AppError');

// Senkron bir middleware oldugu icin (jwt.verify await gerektirmez),
// throw burada Express tarafindan otomatik yakalanir - asyncHandler gerekmez.
function authMiddleware(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw new AppError('Yetkilendirme basligi eksik veya hatali.', 401);
  }

  const token = header.slice('Bearer '.length);

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = payload; // { id, name, role, iat, exp }
    next();
  } catch (err) {
    throw new AppError('Gecersiz veya suresi dolmus token.', 401);
  }
}

module.exports = authMiddleware;

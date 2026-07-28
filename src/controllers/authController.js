const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const prisma = require('../lib/prisma');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');

const login = asyncHandler(async (req, res) => {
  const { pinCode } = req.body;

  if (typeof pinCode !== 'string' || pinCode.trim() === '') {
    throw new AppError('pinCode gerekli.', 400);
  }

  // PIN'ler hash'li oldugu icin dogrudan "WHERE pinCode = ..." ile arama
  // yapamayiz (ayni PIN her hash'lendiginde farkli sonuc uretir - bu
  // bilerek yapilan bir guvenlik ozelligi). Aktif kullanicilari cekip
  // PIN'i her birinin hash'iyle teker teker karsilastiriyoruz. Bir kafede
  // personel sayisi az oldugu icin (onlarca, yuzlerce degil) bu performans
  // acisindan sorun degildir.
  const activeUsers = await prisma.user.findMany({ where: { isActive: true } });

  let matchedUser = null;
  for (const user of activeUsers) {
    const isMatch = await bcrypt.compare(pinCode, user.pinCode);
    if (isMatch) {
      matchedUser = user;
      break;
    }
  }

  if (!matchedUser) {
    throw new AppError('Gecersiz PIN.', 401);
  }

  const token = jwt.sign(
    { id: matchedUser.id, name: matchedUser.name, role: matchedUser.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '12h' }
  );

  return res.status(200).json({
    token,
    user: { id: matchedUser.id, name: matchedUser.name, role: matchedUser.role },
  });
});

module.exports = { login };

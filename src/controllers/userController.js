const bcrypt = require('bcryptjs');
const { Prisma, Role } = require('@prisma/client');
const prisma = require('../lib/prisma');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const { isValidPositiveInt } = require('../utils/validation');

const VALID_ROLES = Object.values(Role);

// pinCode alani asla cevaplarda donmez - hash olsa bile disariya sizdirmaya
// gerek yok. Bu yardimci, DB'den gelen User nesnesini "disari verilebilir"
// bir sekle indirger.
function toSafeUser(user) {
  return { id: user.id, name: user.name, role: user.role, isActive: user.isActive };
}

const listUsers = asyncHandler(async (req, res) => {
  const users = await prisma.user.findMany({
    select: { id: true, name: true, role: true, isActive: true, createdAt: true },
    orderBy: { name: 'asc' },
  });
  return res.status(200).json({ users });
});

const createUser = asyncHandler(async (req, res) => {
  const { name, role, pinCode } = req.body;

  if (typeof name !== 'string' || name.trim() === '') {
    throw new AppError('name gerekli.', 400);
  }
  if (!VALID_ROLES.includes(role)) {
    throw new AppError(`role su degerlerden biri olmali: ${VALID_ROLES.join(', ')}`, 400);
  }
  if (typeof pinCode !== 'string' || !/^\d{4,}$/.test(pinCode)) {
    throw new AppError('pinCode en az 4 haneli, sadece rakamlardan olusan bir dizi olmali.', 400);
  }

  try {
    const user = await prisma.user.create({
      data: { name: name.trim(), role, pinCode: await bcrypt.hash(pinCode, 10) },
    });
    return res.status(201).json({ user: toSafeUser(user) });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(`"${name}" isimli bir kullanici zaten var.`, 400);
    }
    throw err;
  }
});

const updateUser = asyncHandler(async (req, res) => {
  const userId = Number(req.params.id);
  const { role, isActive, pinCode } = req.body;

  if (!isValidPositiveInt(userId)) {
    throw new AppError('Gecerli bir user id gerekli.', 400);
  }

  const data = {};
  if (role !== undefined) {
    if (!VALID_ROLES.includes(role)) {
      throw new AppError(`role su degerlerden biri olmali: ${VALID_ROLES.join(', ')}`, 400);
    }
    data.role = role;
  }
  if (isActive !== undefined) {
    if (typeof isActive !== 'boolean') {
      throw new AppError('isActive true/false olmali.', 400);
    }
    data.isActive = isActive;
  }
  if (pinCode !== undefined) {
    if (typeof pinCode !== 'string' || !/^\d{4,}$/.test(pinCode)) {
      throw new AppError('pinCode en az 4 haneli, sadece rakamlardan olusan bir dizi olmali.', 400);
    }
    data.pinCode = await bcrypt.hash(pinCode, 10);
  }
  if (Object.keys(data).length === 0) {
    throw new AppError('Guncellenecek en az bir alan (role, isActive, pinCode) gerekli.', 400);
  }

  try {
    const user = await prisma.user.update({ where: { id: userId }, data });
    return res.status(200).json({ user: toSafeUser(user) });
  } catch (err) {
    // P2025: Prisma'nin "guncellenecek/silinecek kayit bulunamadi" hatasi.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
      throw new AppError('Kullanici bulunamadi.', 404);
    }
    throw err;
  }
});

module.exports = { listUsers, createUser, updateUser };

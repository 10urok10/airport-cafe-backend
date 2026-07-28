const { Prisma } = require('@prisma/client');
const prisma = require('../lib/prisma');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const { isValidPositiveInt } = require('../utils/validation');

const createProduct = asyncHandler(async (req, res) => {
  const { name, price, category } = req.body;

  if (typeof name !== 'string' || name.trim() === '') {
    throw new AppError('name gerekli.', 400);
  }
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    throw new AppError('price pozitif bir sayi olmali.', 400);
  }
  if (typeof category !== 'string' || category.trim() === '') {
    throw new AppError('category gerekli.', 400);
  }

  try {
    const product = await prisma.product.create({
      data: { name: name.trim(), price: new Prisma.Decimal(price), category: category.trim() },
    });
    return res.status(201).json({ product });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(`"${name}" isimli bir urun zaten var.`, 400);
    }
    throw err;
  }
});

const listProducts = asyncHandler(async (req, res) => {
  const includeInactive = req.query.includeInactive === 'true';

  const products = await prisma.product.findMany({
    where: includeInactive ? {} : { isActive: true },
    include: { ingredients: { include: { ingredient: true } } },
    orderBy: { name: 'asc' },
  });

  return res.status(200).json({ products });
});

const getProduct = asyncHandler(async (req, res) => {
  const productId = Number(req.params.id);
  if (!isValidPositiveInt(productId)) {
    throw new AppError('Gecerli bir product id gerekli.', 400);
  }

  const product = await prisma.product.findUnique({
    where: { id: productId },
    include: { ingredients: { include: { ingredient: true } } },
  });
  if (!product) {
    throw new AppError('Urun bulunamadi.', 404);
  }

  return res.status(200).json({ product });
});

// Kismi guncelleme: sadece body'de gonderilen alanlar degisir. Ornegin
// sadece { "price": 70 } gonderilirse name/category/isActive oldugu gibi
// kalir - PATCH'in (PUT'tan farkli olarak) anlami budur.
const updateProduct = asyncHandler(async (req, res) => {
  const productId = Number(req.params.id);
  const { name, price, category, isActive } = req.body;

  if (!isValidPositiveInt(productId)) {
    throw new AppError('Gecerli bir product id gerekli.', 400);
  }

  const data = {};
  if (name !== undefined) {
    if (typeof name !== 'string' || name.trim() === '') {
      throw new AppError('name bos olamaz.', 400);
    }
    data.name = name.trim();
  }
  if (price !== undefined) {
    if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
      throw new AppError('price pozitif bir sayi olmali.', 400);
    }
    data.price = new Prisma.Decimal(price);
  }
  if (category !== undefined) {
    if (typeof category !== 'string' || category.trim() === '') {
      throw new AppError('category bos olamaz.', 400);
    }
    data.category = category.trim();
  }
  if (isActive !== undefined) {
    if (typeof isActive !== 'boolean') {
      throw new AppError('isActive true/false olmali.', 400);
    }
    data.isActive = isActive;
  }
  if (Object.keys(data).length === 0) {
    throw new AppError('Guncellenecek en az bir alan (name, price, category, isActive) gerekli.', 400);
  }

  try {
    const product = await prisma.product.update({ where: { id: productId }, data });
    return res.status(200).json({ product });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
      throw new AppError('Urun bulunamadi.', 404);
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(`"${name}" isimli bir urun zaten var.`, 400);
    }
    throw err;
  }
});

// Bir urune recete (BOM) satiri ekler/gunceller. Ayni urun+malzeme
// kombinasyonu zaten varsa miktari gunceller (upsert) - schema.prisma'daki
// @@id([productId, ingredientId]) bilesik anahtari sayesinde bu kombinasyon
// dogal olarak tekildir.
const upsertProductIngredient = asyncHandler(async (req, res) => {
  const productId = Number(req.params.id);
  const { ingredientId, usageAmount } = req.body;

  if (!isValidPositiveInt(productId)) {
    throw new AppError('Gecerli bir product id gerekli.', 400);
  }
  if (!isValidPositiveInt(ingredientId)) {
    throw new AppError('Gecerli bir ingredientId gerekli.', 400);
  }
  if (typeof usageAmount !== 'number' || !Number.isFinite(usageAmount) || usageAmount <= 0) {
    throw new AppError('usageAmount pozitif bir sayi olmali.', 400);
  }

  const [product, ingredient] = await Promise.all([
    prisma.product.findUnique({ where: { id: productId } }),
    prisma.ingredient.findUnique({ where: { id: ingredientId } }),
  ]);
  if (!product) {
    throw new AppError('Urun bulunamadi.', 404);
  }
  if (!ingredient) {
    throw new AppError('Malzeme bulunamadi.', 404);
  }

  const bomEntry = await prisma.productIngredient.upsert({
    where: { productId_ingredientId: { productId, ingredientId } },
    update: { usageAmount: new Prisma.Decimal(usageAmount) },
    create: { productId, ingredientId, usageAmount: new Prisma.Decimal(usageAmount) },
  });

  return res.status(200).json({ bomEntry });
});

// Bir malzemeyi urunun recetesinden tamamen cikarir. upsertProductIngredient
// sadece ekleme/miktar guncelleme yapar, silme islevi kasitli olarak ayri
// bir endpoint - DELETE HTTP metodu ile REST anlaminda daha tutarli.
const removeProductIngredient = asyncHandler(async (req, res) => {
  const productId = Number(req.params.id);
  const ingredientId = Number(req.params.ingredientId);

  if (!isValidPositiveInt(productId) || !isValidPositiveInt(ingredientId)) {
    throw new AppError('Gecerli bir product id ve ingredientId gerekli.', 400);
  }

  try {
    await prisma.productIngredient.delete({
      where: { productId_ingredientId: { productId, ingredientId } },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
      throw new AppError('Bu urun icin boyle bir recete satiri bulunamadi.', 404);
    }
    throw err;
  }

  return res.status(204).send();
});

module.exports = {
  createProduct,
  listProducts,
  getProduct,
  updateProduct,
  upsertProductIngredient,
  removeProductIngredient,
};

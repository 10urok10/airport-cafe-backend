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

// Varyantlari fiyata gore siraliyoruz (kucukten buyuge) - siparis ekraninda
// "Orta" hep "Buyuk"ten once gorunsun diye, isim alfabetigine guvenmiyoruz.
const PRODUCT_INCLUDE = {
  ingredients: { include: { ingredient: true } },
  variants: { include: { ingredients: { include: { ingredient: true } } }, orderBy: { price: 'asc' } },
  extraOptions: { include: { extra: true }, orderBy: { extra: { name: 'asc' } } },
};

const listProducts = asyncHandler(async (req, res) => {
  const includeInactive = req.query.includeInactive === 'true';

  const products = await prisma.product.findMany({
    where: includeInactive ? {} : { isActive: true },
    include: PRODUCT_INCLUDE,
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
    include: PRODUCT_INCLUDE,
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

// Bir urune boy varyanti (orn. "Orta", "Buyuk") ekler. Ayni urun+isim
// kombinasyonu zaten varsa (schema'daki @@unique([productId, name])) P2002
// firlatir - iki ayri "Buyuk" varyantina izin vermiyoruz.
const createVariant = asyncHandler(async (req, res) => {
  const productId = Number(req.params.id);
  const { name, price } = req.body;

  if (!isValidPositiveInt(productId)) {
    throw new AppError('Gecerli bir product id gerekli.', 400);
  }
  if (typeof name !== 'string' || name.trim() === '') {
    throw new AppError('name gerekli.', 400);
  }
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    throw new AppError('price pozitif bir sayi olmali.', 400);
  }

  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) {
    throw new AppError('Urun bulunamadi.', 404);
  }

  try {
    const variant = await prisma.productVariant.create({
      data: { productId, name: name.trim(), price: new Prisma.Decimal(price) },
    });
    return res.status(201).json({ variant });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(`Bu urunde "${name}" isimli bir varyant zaten var.`, 400);
    }
    throw err;
  }
});

// Kismi guncelleme: sadece body'de gonderilen alanlar (name ve/veya price)
// degisir - updateProduct ile ayni desen.
const updateVariant = asyncHandler(async (req, res) => {
  const productId = Number(req.params.id);
  const variantId = Number(req.params.variantId);
  const { name, price } = req.body;

  if (!isValidPositiveInt(productId) || !isValidPositiveInt(variantId)) {
    throw new AppError('Gecerli bir product id ve variantId gerekli.', 400);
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
  if (Object.keys(data).length === 0) {
    throw new AppError('Guncellenecek en az bir alan (name, price) gerekli.', 400);
  }

  try {
    const variant = await prisma.productVariant.update({
      where: { id: variantId, productId },
      data,
    });
    return res.status(200).json({ variant });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
      throw new AppError('Bu urun icin boyle bir varyant bulunamadi.', 404);
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(`Bu urunde "${name}" isimli bir varyant zaten var.`, 400);
    }
    throw err;
  }
});

// Varyanti tamamen kaldirir. Daha once bir sipariste kullanilmissa
// (order_items.variant_id) FK kisiti (ON DELETE RESTRICT) silmeyi engeller -
// Product/Ingredient'ta oldugu gibi burada da "siparise konu olmus bir seyi
// hard-delete etme" kurali gecerli; hata generic errorHandler tarafindan
// 400'e cevrilir.
const deleteVariant = asyncHandler(async (req, res) => {
  const productId = Number(req.params.id);
  const variantId = Number(req.params.variantId);

  if (!isValidPositiveInt(productId) || !isValidPositiveInt(variantId)) {
    throw new AppError('Gecerli bir product id ve variantId gerekli.', 400);
  }

  try {
    await prisma.productVariant.delete({ where: { id: variantId, productId } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
      throw new AppError('Bu urun icin boyle bir varyant bulunamadi.', 404);
    }
    // P2003: FK kisiti (ON DELETE RESTRICT) - bu varyant en az bir siparis
    // kaleminde kullanilmis. Bu, generic errorHandler'in "Gecersiz istek
    // verisi" mesajina dusmesindense burada acikca aciklanmali.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
      throw new AppError('Bu boy en az bir sipariste kullanilmis, silinemez.', 400);
    }
    throw err;
  }

  return res.status(204).send();
});

// Bir varyanta recete (BOM) satiri ekler/gunceller - upsertProductIngredient
// ile ayni desen, sadece urun yerine varyanta bagli.
const upsertVariantIngredient = asyncHandler(async (req, res) => {
  const variantId = Number(req.params.variantId);
  const { ingredientId, usageAmount } = req.body;

  if (!isValidPositiveInt(variantId)) {
    throw new AppError('Gecerli bir variantId gerekli.', 400);
  }
  if (!isValidPositiveInt(ingredientId)) {
    throw new AppError('Gecerli bir ingredientId gerekli.', 400);
  }
  if (typeof usageAmount !== 'number' || !Number.isFinite(usageAmount) || usageAmount <= 0) {
    throw new AppError('usageAmount pozitif bir sayi olmali.', 400);
  }

  const [variant, ingredient] = await Promise.all([
    prisma.productVariant.findUnique({ where: { id: variantId } }),
    prisma.ingredient.findUnique({ where: { id: ingredientId } }),
  ]);
  if (!variant || variant.productId !== Number(req.params.id)) {
    throw new AppError('Bu urun icin boyle bir varyant bulunamadi.', 404);
  }
  if (!ingredient) {
    throw new AppError('Malzeme bulunamadi.', 404);
  }

  const bomEntry = await prisma.productVariantIngredient.upsert({
    where: { variantId_ingredientId: { variantId, ingredientId } },
    update: { usageAmount: new Prisma.Decimal(usageAmount) },
    create: { variantId, ingredientId, usageAmount: new Prisma.Decimal(usageAmount) },
  });

  return res.status(200).json({ bomEntry });
});

const removeVariantIngredient = asyncHandler(async (req, res) => {
  const variantId = Number(req.params.variantId);
  const ingredientId = Number(req.params.ingredientId);

  if (!isValidPositiveInt(variantId) || !isValidPositiveInt(ingredientId)) {
    throw new AppError('Gecerli bir variantId ve ingredientId gerekli.', 400);
  }

  try {
    await prisma.productVariantIngredient.delete({
      where: { variantId_ingredientId: { variantId, ingredientId } },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
      throw new AppError('Bu varyant icin boyle bir recete satiri bulunamadi.', 404);
    }
    throw err;
  }

  return res.status(204).send();
});

// Bir urune ("Americano") hangi ekstra urunun ("Ekstra Shot") siparis
// ekraninda birlikte sunulacagini isaretler - stok/BOM'a hic dokunmaz,
// sadece katalog eslesmesi. extraId'nin gercekten "Ekstralar"
// kategorisinde bir urun olmasi zorunlu tutuluyor - rastgele herhangi bir
// urunu "ekstra" gibi baglamak kavram karisikligina yol acardi.
const addExtraOption = asyncHandler(async (req, res) => {
  const productId = Number(req.params.id);
  const { extraId } = req.body;

  if (!isValidPositiveInt(productId)) {
    throw new AppError('Gecerli bir product id gerekli.', 400);
  }
  if (!isValidPositiveInt(extraId)) {
    throw new AppError('Gecerli bir extraId gerekli.', 400);
  }
  if (productId === extraId) {
    throw new AppError('Bir urun kendi kendisinin ekstrasi olamaz.', 400);
  }

  const [product, extra] = await Promise.all([
    prisma.product.findUnique({ where: { id: productId } }),
    prisma.product.findUnique({ where: { id: extraId } }),
  ]);
  if (!product) {
    throw new AppError('Urun bulunamadi.', 404);
  }
  if (!extra) {
    throw new AppError('Ekstra urun bulunamadi.', 404);
  }
  if (extra.category !== 'Ekstralar') {
    throw new AppError('Sadece "Ekstralar" kategorisindeki urunler ekstra olarak baglanabilir.', 400);
  }

  try {
    const extraOption = await prisma.productExtra.create({
      data: { productId, extraId },
      include: { extra: true },
    });
    return res.status(201).json({ extraOption });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError('Bu ekstra zaten bu urune baglanmis.', 400);
    }
    throw err;
  }
});

// Eslesmeyi kaldirir. product_extras tablosunu hicbir siparis referans
// almadigi icin (bkz. schema.prisma) burada asla bir FK kisiti (P2003) ile
// karsilasilmaz - eslesme, gecmiste kac kez siparis edilmis olursa olsun
// her zaman kisitlamasiz silinebilir.
const removeExtraOption = asyncHandler(async (req, res) => {
  const productId = Number(req.params.id);
  const extraId = Number(req.params.extraId);

  if (!isValidPositiveInt(productId) || !isValidPositiveInt(extraId)) {
    throw new AppError('Gecerli bir product id ve extraId gerekli.', 400);
  }

  try {
    await prisma.productExtra.delete({
      where: { productId_extraId: { productId, extraId } },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
      throw new AppError('Bu urun icin boyle bir ekstra eslesmesi bulunamadi.', 404);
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
  createVariant,
  updateVariant,
  deleteVariant,
  upsertVariantIngredient,
  removeVariantIngredient,
  addExtraOption,
  removeExtraOption,
};

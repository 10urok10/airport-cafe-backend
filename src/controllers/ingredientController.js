const { Prisma, StockReason } = require('@prisma/client');
const prisma = require('../lib/prisma');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const { adjustIngredientStock } = require('../utils/stockAdjust');
const { isValidPositiveInt } = require('../utils/validation');

// Bu endpoint uzerinden sadece "manuel" nedenler girilebilir. SALE ve
// CANCELLATION_REVERSAL sistem tarafindan (siparis akisinda) otomatik
// uretilir, kullanicinin elle bu iki nedeni girmesine izin vermiyoruz.
const MANUAL_REASONS = [StockReason.RESTOCK, StockReason.WASTE, StockReason.MANUAL_ADJUSTMENT];

// "Kirmizi renk" gibi gorsel kararlar frontend'e ait. Bu endpoint sadece
// "bu malzeme az mi?" sorusunun cevabini hazir bir boolean olarak sunar,
// boylece frontend hicbir hesap yapmadan dogrudan kullanabilir.
const listIngredients = asyncHandler(async (req, res) => {
  const lowStockOnly = req.query.lowStockOnly === 'true';

  const ingredients = await prisma.ingredient.findMany({ orderBy: { name: 'asc' } });

  const withFlag = ingredients.map((ingredient) => ({
    ...ingredient,
    isLowStock: new Prisma.Decimal(ingredient.stockQuantity).lessThan(ingredient.minStockThreshold),
  }));

  const result = lowStockOnly ? withFlag.filter((i) => i.isLowStock) : withFlag;

  return res.status(200).json({ ingredients: result });
});

// Yepyeni bir malzeme tanimlar. Baslangic stogu sifirdan buyukse, bunu
// StockReason.INITIAL_STOCK ile Stock_Transactions'a da logluyoruz -
// boylece bir malzemenin sahip oldugu HER birim stok, "nereden geldigi"
// izlenebilir bir audit kaydina sahip olur (satin alma/tedarikci teslimati
// disinda, ilk kurulumda girilen stok da bir istisna olmasin diye).
const createIngredient = asyncHandler(async (req, res) => {
  const { name, unit, stockQuantity, minStockThreshold, costPerUnit } = req.body;

  if (typeof name !== 'string' || name.trim() === '') {
    throw new AppError('name gerekli.', 400);
  }
  if (typeof unit !== 'string' || unit.trim() === '') {
    throw new AppError('unit gerekli.', 400);
  }
  if (typeof stockQuantity !== 'number' || !Number.isFinite(stockQuantity) || stockQuantity < 0) {
    throw new AppError('stockQuantity negatif olmayan bir sayi olmali.', 400);
  }
  if (
    minStockThreshold !== undefined &&
    (typeof minStockThreshold !== 'number' || !Number.isFinite(minStockThreshold) || minStockThreshold < 0)
  ) {
    throw new AppError('minStockThreshold negatif olmayan bir sayi olmali.', 400);
  }
  if (
    costPerUnit !== undefined &&
    (typeof costPerUnit !== 'number' || !Number.isFinite(costPerUnit) || costPerUnit < 0)
  ) {
    throw new AppError('costPerUnit negatif olmayan bir sayi olmali.', 400);
  }

  try {
    const ingredient = await prisma.$transaction(async (tx) => {
      const created = await tx.ingredient.create({
        data: {
          name: name.trim(),
          unit: unit.trim(),
          stockQuantity: new Prisma.Decimal(stockQuantity),
          minStockThreshold: new Prisma.Decimal(minStockThreshold ?? 0),
          costPerUnit: new Prisma.Decimal(costPerUnit ?? 0),
        },
      });

      if (new Prisma.Decimal(stockQuantity).greaterThan(0)) {
        await tx.stockTransaction.create({
          data: {
            ingredientId: created.id,
            changeAmount: created.stockQuantity,
            reason: StockReason.INITIAL_STOCK,
          },
        });
      }

      return created;
    });

    return res.status(201).json({ ingredient });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(`"${name}" isimli bir malzeme zaten var.`, 400);
    }
    throw err;
  }
});

const createStockAdjustment = asyncHandler(async (req, res) => {
  const ingredientId = Number(req.params.id);
  const { changeAmount, reason } = req.body;

  if (!isValidPositiveInt(ingredientId)) {
    throw new AppError('Gecerli bir ingredient id gerekli.', 400);
  }
  if (typeof changeAmount !== 'number' || !Number.isFinite(changeAmount) || changeAmount === 0) {
    throw new AppError('changeAmount sifirdan farkli bir sayi olmali.', 400);
  }
  if (!MANUAL_REASONS.includes(reason)) {
    throw new AppError(`reason su degerlerden biri olmali: ${MANUAL_REASONS.join(', ')}`, 400);
  }
  if (reason === StockReason.RESTOCK && changeAmount <= 0) {
    throw new AppError('RESTOCK icin changeAmount pozitif olmali.', 400);
  }
  if (reason === StockReason.WASTE && changeAmount >= 0) {
    throw new AppError('WASTE icin changeAmount negatif olmali.', 400);
  }

  const delta = new Prisma.Decimal(changeAmount);

  const updated = await prisma.$transaction(async (tx) => {
    const result = await adjustIngredientStock(tx, ingredientId, delta);

    if (!result) {
      const ingredient = await tx.ingredient.findUnique({ where: { id: ingredientId } });
      if (!ingredient) {
        throw new AppError('Malzeme bulunamadi.', 404);
      }
      throw new AppError('Bu miktar dusulurse stok sifirin altina iner.', 400);
    }

    await tx.stockTransaction.create({
      data: { ingredientId, changeAmount: delta, reason },
    });

    return result;
  });

  return res.status(201).json({
    ingredient: {
      id: updated.id,
      name: updated.name,
      stockQuantity: updated.stock_quantity,
      minStockThreshold: updated.min_stock_threshold,
    },
  });
});

// Malzemenin TANIMINI (ad, birim, dusuk stok esigi) gunceller. stockQuantity
// kasitli olarak buradan degistirilemez - stok miktari sadece
// createStockAdjustment (POST /:id/stock-adjustments) uzerinden degismeli,
// cunku o yol her degisikligi bir 'reason' ile Stock_Transactions'a loglar.
// Buradan sessizce stok degistirmeye izin versek, audit izi kirilirdi.
const updateIngredient = asyncHandler(async (req, res) => {
  const ingredientId = Number(req.params.id);
  const { name, unit, minStockThreshold, costPerUnit, stockQuantity } = req.body;

  if (!isValidPositiveInt(ingredientId)) {
    throw new AppError('Gecerli bir ingredient id gerekli.', 400);
  }
  if (stockQuantity !== undefined) {
    throw new AppError(
      'stockQuantity bu endpoint uzerinden degistirilemez. POST /ingredients/:id/stock-adjustments kullanin.',
      400
    );
  }

  const data = {};
  if (name !== undefined) {
    if (typeof name !== 'string' || name.trim() === '') {
      throw new AppError('name bos olamaz.', 400);
    }
    data.name = name.trim();
  }
  if (unit !== undefined) {
    if (typeof unit !== 'string' || unit.trim() === '') {
      throw new AppError('unit bos olamaz.', 400);
    }
    data.unit = unit.trim();
  }
  if (minStockThreshold !== undefined) {
    if (typeof minStockThreshold !== 'number' || !Number.isFinite(minStockThreshold) || minStockThreshold < 0) {
      throw new AppError('minStockThreshold negatif olmayan bir sayi olmali.', 400);
    }
    data.minStockThreshold = new Prisma.Decimal(minStockThreshold);
  }
  if (costPerUnit !== undefined) {
    if (typeof costPerUnit !== 'number' || !Number.isFinite(costPerUnit) || costPerUnit < 0) {
      throw new AppError('costPerUnit negatif olmayan bir sayi olmali.', 400);
    }
    data.costPerUnit = new Prisma.Decimal(costPerUnit);
  }
  if (Object.keys(data).length === 0) {
    throw new AppError('Guncellenecek en az bir alan (name, unit, minStockThreshold, costPerUnit) gerekli.', 400);
  }

  try {
    const ingredient = await prisma.ingredient.update({ where: { id: ingredientId }, data });
    return res.status(200).json({ ingredient });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
      throw new AppError('Malzeme bulunamadi.', 404);
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(`"${name}" isimli bir malzeme zaten var.`, 400);
    }
    throw err;
  }
});

module.exports = { listIngredients, createIngredient, createStockAdjustment, updateIngredient };

const { Prisma, OrderStatus, InvoiceStatus } = require('@prisma/client');
const prisma = require('../lib/prisma');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');

function todayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// "YYYY-MM-DD" -> o gunun basi (Date). Gecersiz tarihleri (orn. 2026-02-30,
// ki JS bunu sessizce Mart'a "tasar") reddetmek icin geri uretilen
// yil/ay/gun bileşenlerini orijinal girdiyle karsilastiriyoruz.
function parseDateParam(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return null;
  }
  const start = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(start.getTime())) {
    return null;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  if (start.getFullYear() !== y || start.getMonth() + 1 !== m || start.getDate() !== d) {
    return null;
  }
  return start;
}

const getDailySummary = asyncHandler(async (req, res) => {
  const dateStr = req.query.date || todayDateString();
  const startOfDay = parseDateParam(dateStr);
  if (!startOfDay) {
    throw new AppError('Gecerli bir tarih (YYYY-MM-DD) gerekli.', 400);
  }
  const endOfDay = new Date(startOfDay);
  endOfDay.setDate(endOfDay.getDate() + 1);

  const topN = Math.min(Math.max(Number(req.query.topN) || 5, 1), 20);

  const orders = await prisma.order.findMany({
    where: { createdAt: { gte: startOfDay, lt: endOfDay } },
    include: { invoice: true, items: { include: { product: true } } },
  });

  let totalRevenue = new Prisma.Decimal(0);
  let paidOrders = 0;
  let cancelledOrders = 0;
  let refundCount = 0;
  let refundTotal = new Prisma.Decimal(0);
  const byPaymentMethod = new Map();
  const productSales = new Map();

  for (const order of orders) {
    const invoice = order.invoice;
    if (!invoice) continue; // Her siparisin faturasi olusma aninda yaratilir; guvenlik amacli kontrol.

    // Order.status'u tek dogruluk kaynagi olarak kullaniyoruz - "iptal edildi
    // mi?" sorusunun cevabi burada. Invoice.status normalde bununla senkron
    // olur (bkz. updateOrderStatus), ama herhangi bir sebeple (gecmis veri,
    // ileride bir bug) ayrisirsa bile, iptal edilmis bir siparis ASLA gelir
    // sayilmamali - bu yuzden invoice.status'a degil, order.status'a bakiyoruz.
    if (order.status === OrderStatus.CANCELLED) {
      cancelledOrders += 1;
      refundCount += 1;
      refundTotal = refundTotal.plus(invoice.totalAmount);
      continue;
    }

    if (invoice.status === InvoiceStatus.PAID) {
      paidOrders += 1;
      totalRevenue = totalRevenue.plus(invoice.totalAmount);

      const pmEntry = byPaymentMethod.get(invoice.paymentMethod) || { count: 0, total: new Prisma.Decimal(0) };
      pmEntry.count += 1;
      pmEntry.total = pmEntry.total.plus(invoice.totalAmount);
      byPaymentMethod.set(invoice.paymentMethod, pmEntry);

      for (const item of order.items) {
        const entry = productSales.get(item.productId) || {
          name: item.product.name,
          quantitySold: 0,
          revenue: new Prisma.Decimal(0),
        };
        entry.quantitySold += item.quantity;
        entry.revenue = entry.revenue.plus(new Prisma.Decimal(item.unitPrice).times(item.quantity));
        productSales.set(item.productId, entry);
      }
    }
  }

  const topProducts = [...productSales.entries()]
    .map(([productId, v]) => ({
      productId,
      name: v.name,
      quantitySold: v.quantitySold,
      revenue: v.revenue.toFixed(2),
    }))
    .sort((a, b) => b.quantitySold - a.quantitySold)
    .slice(0, topN);

  const paymentMethodBreakdown = [...byPaymentMethod.entries()].map(([paymentMethod, v]) => ({
    paymentMethod,
    count: v.count,
    total: v.total.toFixed(2),
  }));

  return res.status(200).json({
    date: dateStr,
    totalOrders: orders.length,
    paidOrders,
    cancelledOrders,
    revenue: {
      total: totalRevenue.toFixed(2),
      byPaymentMethod: paymentMethodBreakdown,
    },
    refunds: {
      count: refundCount,
      total: refundTotal.toFixed(2),
    },
    topProducts,
  });
});

// Bir urunun BOM'una (Product_Ingredients) gore toplam malzeme maliyetini
// hesaplar. costPerUnit hic girilmemis (varsayilan 0) malzemeler icin
// maliyet katkisi 0 cikar - bu "malzeme bedava" anlamina gelmez, sadece
// "henuz maliyet verisi girilmemis" demektir. costDataComplete alani bunu
// acikca isaretler, boylece rapor okuyan kisi %100 gibi yanilti bir marja
// kor kor guvenmez.
function computeProductCost(product) {
  let cost = new Prisma.Decimal(0);
  let costDataComplete = true;
  const costBreakdown = [];

  for (const link of product.ingredients) {
    const usageAmount = new Prisma.Decimal(link.usageAmount);
    const costPerUnit = new Prisma.Decimal(link.ingredient.costPerUnit);
    const lineCost = usageAmount.times(costPerUnit);
    cost = cost.plus(lineCost);

    if (costPerUnit.isZero()) {
      costDataComplete = false;
    }

    costBreakdown.push({
      ingredientId: link.ingredientId,
      name: link.ingredient.name,
      usageAmount: usageAmount.toString(),
      unit: link.ingredient.unit,
      costPerUnit: costPerUnit.toFixed(4),
      lineCost: lineCost.toFixed(2),
    });
  }

  if (product.ingredients.length === 0) {
    costDataComplete = false; // recete hic tanimlanmamis - maliyet bilinmiyor.
  }

  return { cost, costDataComplete, costBreakdown };
}

// Tek bir satirin (urun VEYA bir urunun tek bir boyu) fiyat/maliyet/marj
// hesabini yapar - computeProductCost zaten sadece bir 'ingredients' listesi
// bekledigi icin hem Product hem ProductVariant icin aynen calisir.
function buildMarginRow({ productId, variantId, name, isActive, price, ingredients }) {
  const priceDecimal = new Prisma.Decimal(price);
  const { cost, costDataComplete, costBreakdown } = computeProductCost({ ingredients });
  const margin = priceDecimal.minus(cost);
  const marginPercent = priceDecimal.isZero() ? null : margin.dividedBy(priceDecimal).times(100);

  return {
    productId,
    variantId,
    name,
    isActive,
    price: priceDecimal.toFixed(2),
    cost: cost.toFixed(2),
    margin: margin.toFixed(2),
    marginPercent: marginPercent === null ? null : marginPercent.toFixed(2),
    costDataComplete,
    costBreakdown,
  };
}

const getProductMargins = asyncHandler(async (req, res) => {
  const includeInactive = req.query.includeInactive === 'true';

  const products = await prisma.product.findMany({
    where: includeInactive ? {} : { isActive: true },
    include: {
      ingredients: { include: { ingredient: true } },
      variants: { include: { ingredients: { include: { ingredient: true } } }, orderBy: { price: 'asc' } },
    },
    orderBy: { name: 'asc' },
  });

  // Boyu olan bir urunun kendi fiyati/receteyi siparis akisinda artik hic
  // kullanilmiyor (bkz. orderController.js + frontend CLAUDE.md) - bu yuzden
  // tek bir "urun" satiri yerine, her boy kendi fiyati/maliyetiyle ayri bir
  // satir olarak raporlanir. Boyu olmayan urunler eskisi gibi tek satir.
  const report = products.flatMap((product) => {
    if (product.variants.length > 0) {
      return product.variants.map((variant) =>
        buildMarginRow({
          productId: product.id,
          variantId: variant.id,
          name: `${product.name} (${variant.name})`,
          isActive: product.isActive,
          price: variant.price,
          ingredients: variant.ingredients,
        })
      );
    }

    return [
      buildMarginRow({
        productId: product.id,
        variantId: null,
        name: product.name,
        isActive: product.isActive,
        price: product.price,
        ingredients: product.ingredients,
      }),
    ];
  });

  return res.status(200).json({ products: report });
});

module.exports = { getDailySummary, getProductMargins };

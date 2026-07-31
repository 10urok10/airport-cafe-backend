const { Prisma, OrderStatus, StockReason, InvoiceStatus } = require('@prisma/client');
const prisma = require('../lib/prisma');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const { aggregateIngredientUsage } = require('../utils/bom');
const { adjustIngredientStock } = require('../utils/stockAdjust');
const { isValidPositiveInt } = require('../utils/validation');

// Siparis detayi donen her yerde ayni sekli kullanmak icin ortak bir include.
// items.product.name'i eklememizin sebebi: mutfak ekraninin "ne hazirlanacak"
// diye sadece productId degil, urun adini da gormesi gerekiyor.
const ORDER_DETAIL_INCLUDE = {
  items: {
    include: {
      product: { select: { name: true } },
      variant: { select: { name: true } },
      modifiers: { include: { modifier: { select: { name: true } } } },
    },
  },
  invoice: true,
};

// Bir siparisin hangi durumdan hangi duruma gecebilecegini tanimlar.
// Bos dizi = terminal durum, oradan baska hicbir yere gecilemez.
const ALLOWED_TRANSITIONS = {
  [OrderStatus.PENDING]: [OrderStatus.PREPARING, OrderStatus.CANCELLED],
  [OrderStatus.PREPARING]: [OrderStatus.COMPLETED, OrderStatus.CANCELLED],
  [OrderStatus.COMPLETED]: [],
  [OrderStatus.CANCELLED]: [],
};

// Idempotency anahtari zaten kullanilmis oldugunda, transaction icinde
// firlatilir ve transaction disinda "mevcut siparisi geri dondur" akisina
// yonlendirmek icin ozel olarak yakalanir.
class IdempotencyConflictError extends Error {}

function validateOrderPayload(body) {
  const { paymentMethod, items, taxRate, discount, idempotencyKey, isStaffOrder } = body;

  if (typeof paymentMethod !== 'string' || paymentMethod.trim() === '') {
    throw new AppError('paymentMethod gerekli.', 400);
  }
  if (isStaffOrder !== undefined && typeof isStaffOrder !== 'boolean') {
    throw new AppError('isStaffOrder bir boolean olmali.', 400);
  }
  // Prisma, idempotencyKey icin string bekler (schema'da String?). Yanlis
  // tipte bir deger (orn. sayi) gonderilirse Prisma sorgu katmaninda
  // dogrudan hata firlatir - bu, bizim AppError/400 mekanizmamizin disinda
  // kalir ve yakalanmadan 500'e duser. Onu burada, en basta engelliyoruz.
  if (idempotencyKey !== undefined && typeof idempotencyKey !== 'string') {
    throw new AppError('idempotencyKey bir metin (string) olmali.', 400);
  }
  if (taxRate !== undefined && (typeof taxRate !== 'number' || !Number.isFinite(taxRate) || taxRate < 0)) {
    throw new AppError('taxRate negatif olamaz.', 400);
  }
  if (discount !== undefined && (typeof discount !== 'number' || !Number.isFinite(discount) || discount < 0)) {
    throw new AppError('discount negatif olamaz.', 400);
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('En az bir siparis kalemi (items) gerekli.', 400);
  }
  for (const item of items) {
    if (!isValidPositiveInt(item.productId) || !isValidPositiveInt(item.quantity)) {
      throw new AppError('Her item icin gecerli productId ve pozitif tam sayi quantity gerekli.', 400);
    }
    if (item.variantId !== undefined && item.variantId !== null && !isValidPositiveInt(item.variantId)) {
      throw new AppError('variantId gecerli bir pozitif tam sayi olmali.', 400);
    }
    if (item.modifierIds !== undefined) {
      if (!Array.isArray(item.modifierIds) || item.modifierIds.some((id) => !isValidPositiveInt(id))) {
        throw new AppError('modifierIds pozitif tam sayilardan olusan bir dizi olmali.', 400);
      }
    }
  }
}

function findExistingOrderByIdempotencyKey(idempotencyKey) {
  return prisma.order.findUnique({
    where: { idempotencyKey },
    include: ORDER_DETAIL_INCLUDE,
  });
}

const createOrder = asyncHandler(async (req, res) => {
  validateOrderPayload(req.body);

  const { paymentMethod, taxRate = 0, discount = 0, idempotencyKey, items, isStaffOrder = false } = req.body;

  // Siparisi olusturan VE odemeyi isleyen kisi, artik body'den degil,
  // authMiddleware'in token'dan cozup req.user'a yazdigi kimlikten okunur.
  // Boylece bir kullanici, baskasinin adina siparis olusturamaz.
  const staffId = req.user.id;

  // 1) Idempotency kisa yolu: ayni anahtarla daha once basariyla islenmis
  // bir siparis varsa, is mantigini tekrar calistirmadan aynen geri donuyoruz.
  if (idempotencyKey) {
    const existing = await findExistingOrderByIdempotencyKey(idempotencyKey);
    if (existing) {
      return res.status(200).json({ order: existing, replayed: true });
    }
  }

  // 2) Urunleri, receteleriyle (Product_Ingredients / BOM), varyantlariyla
  // (boy secenekleri, kendi fiyati/receteleri) VE modifier'lariyla (ekstralar,
  // kendi fiyat eki/receteleri) birlikte cekiyoruz. Sadece isActive=true
  // urunlere siparis verilebilir.
  const productIds = [...new Set(items.map((i) => i.productId))];
  const products = await prisma.product.findMany({
    where: { id: { in: productIds }, isActive: true },
    include: {
      ingredients: true,
      variants: { include: { ingredients: true } },
      modifiers: { include: { ingredients: true } },
    },
  });

  if (products.length !== productIds.length) {
    const foundIds = new Set(products.map((p) => p.id));
    const missing = productIds.filter((id) => !foundIds.has(id));
    throw new AppError(`Gecersiz veya pasif urun(ler): ${missing.join(', ')}`, 400);
  }
  const productMap = new Map(products.map((p) => [p.id, p]));
  const variantMap = new Map(products.flatMap((p) => p.variants).map((v) => [v.id, v]));
  const modifierMap = new Map(products.flatMap((p) => p.modifiers).map((m) => [m.id, m]));

  // variantId/modifierIds verilmisse, gercekten belirtilen urune ait olmali -
  // aksi halde biri Latte'nin productId'siyle Americano'nun variantId'sini
  // gonderip yanlis fiyat/recete kullanilmasina sebep olabilir.
  for (const item of items) {
    if (item.variantId != null) {
      const variant = variantMap.get(item.variantId);
      if (!variant || variant.productId !== item.productId) {
        throw new AppError(`Gecersiz variantId: ${item.variantId}`, 400);
      }
    }
    for (const modifierId of item.modifierIds ?? []) {
      const modifier = modifierMap.get(modifierId);
      if (!modifier || modifier.productId !== item.productId) {
        throw new AppError(`Gecersiz modifierId: ${modifierId}`, 400);
      }
    }
  }

  // 3) Fiyati SU ANKI urun/varyant fiyati + secilen modifier'larin fiyat
  // eklerinden "anlik goruntu" (snapshot) olarak aliyoruz. Ileride fiyat
  // degisirse bile bu siparisin gecmis kaydi degismez. isStaffOrder=true ise
  // (personel tuketimi) fiyat 0 olarak kaydedilir; stok dususu ve mutfak
  // akisi normal siparisten farksiz calisir, sadece gelire yansimaz - ayri
  // bir alan/rapor gerekmeden totalAmount kendiliginden 0 cikar.
  const orderItemsInput = items.map((item) => {
    const product = productMap.get(item.productId);
    const variant = item.variantId ? variantMap.get(item.variantId) : null;
    const modifierIds = item.modifierIds ?? [];
    const basePrice = variant ? variant.price : product.price;
    const modifiersTotal = modifierIds.reduce(
      (sum, id) => sum.plus(new Prisma.Decimal(modifierMap.get(id).priceDelta)),
      new Prisma.Decimal(0)
    );
    return {
      productId: product.id,
      variantId: variant ? variant.id : null,
      modifierIds,
      quantity: item.quantity,
      unitPrice: isStaffOrder ? new Prisma.Decimal(0) : new Prisma.Decimal(basePrice).plus(modifiersTotal),
    };
  });

  const subtotal = orderItemsInput.reduce(
    (sum, oi) => sum.plus(new Prisma.Decimal(oi.unitPrice).times(oi.quantity)),
    new Prisma.Decimal(0)
  );
  const discountDecimal = new Prisma.Decimal(discount);
  const taxRateDecimal = new Prisma.Decimal(taxRate);
  const totalAmount = subtotal.minus(discountDecimal).times(taxRateDecimal.dividedBy(100).plus(1));

  if (totalAmount.lessThan(0)) {
    throw new AppError('Indirim, ara toplamdan buyuk olamaz.', 400);
  }

  // 4) Siparisteki tum kalemler icin gereken toplam malzeme miktarini
  // (ingredientId -> toplam miktar) tek bir haritada topluyoruz. Ayni malzeme
  // birden fazla urunde geciyorsa tek bir stok dususu yapmamiz gerekir.
  const requiredByIngredient = aggregateIngredientUsage(items, productMap, variantMap, modifierMap);

  // Deadlock riskini azaltmak icin malzemeleri her zaman ayni sirada
  // (id'ye gore artan) guncelliyoruz.
  const ingredientIds = [...requiredByIngredient.keys()].sort((a, b) => a - b);
  const lowStockWarnings = [];

  let order;
  try {
    order = await prisma.$transaction(async (tx) => {
      let createdOrder;
      try {
        createdOrder = await tx.order.create({
          data: {
            createdById: staffId,
            idempotencyKey: idempotencyKey || null,
            // Personel siparisi mutfak kuyruguna (Bekleyen/Hazirlaniyor) hic
            // girmemeli - stok yine asagida normal siparisle ayni sekilde
            // dusuluyor, sadece "hazirlanmasi beklenen" bir siparis gibi
            // gorunmesin diye direkt COMPLETED ile olusturuluyor.
            status: isStaffOrder ? OrderStatus.COMPLETED : OrderStatus.PENDING,
          },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw new IdempotencyConflictError();
        }
        throw err;
      }

      // createMany kullanmiyoruz cunku her kalemin id'sine ihtiyacimiz var
      // (asagida OrderItemModifier satirlarini o id'ye baglamak icin) -
      // createMany bunu geri dondurmez.
      for (const oi of orderItemsInput) {
        const createdItem = await tx.orderItem.create({
          data: {
            orderId: createdOrder.id,
            productId: oi.productId,
            variantId: oi.variantId,
            quantity: oi.quantity,
            unitPrice: oi.unitPrice,
          },
        });

        if (oi.modifierIds.length > 0) {
          await tx.orderItemModifier.createMany({
            data: oi.modifierIds.map((modifierId) => ({
              orderItemId: createdItem.id,
              modifierId,
              priceDelta: modifierMap.get(modifierId).priceDelta,
            })),
          });
        }
      }

      for (const ingredientId of ingredientIds) {
        const amount = requiredByIngredient.get(ingredientId);

        const updated = await adjustIngredientStock(tx, ingredientId, amount.negated());

        if (!updated) {
          const ingredient = await tx.ingredient.findUnique({ where: { id: ingredientId } });
          throw new AppError(
            `Yetersiz stok: ${ingredient ? ingredient.name : 'ID ' + ingredientId}`,
            400
          );
        }

        const newStock = new Prisma.Decimal(updated.stock_quantity);
        const threshold = new Prisma.Decimal(updated.min_stock_threshold);
        if (newStock.lessThan(threshold)) {
          const warning = `Dusuk stok uyarisi: ${updated.name} (kalan: ${newStock.toString()})`;
          console.warn(warning);
          lowStockWarnings.push(warning);
        }

        await tx.stockTransaction.create({
          data: { ingredientId, changeAmount: amount.negated(), reason: StockReason.SALE },
        });
      }

      await tx.invoice.create({
        data: {
          orderId: createdOrder.id,
          totalAmount,
          status: InvoiceStatus.PAID,
          taxRate: taxRateDecimal,
          discount: discountDecimal,
          processedById: staffId,
          paymentMethod,
        },
      });

      return tx.order.findUniqueOrThrow({
        where: { id: createdOrder.id },
        include: ORDER_DETAIL_INCLUDE,
      });
    });
  } catch (err) {
    if (err instanceof IdempotencyConflictError) {
      const existing = await findExistingOrderByIdempotencyKey(idempotencyKey);
      if (existing) {
        return res.status(200).json({ order: existing, replayed: true });
      }
    }
    throw err;
  }

  return res.status(201).json({ order, lowStockWarnings });
});

const updateOrderStatus = asyncHandler(async (req, res) => {
  const orderId = Number(req.params.id);
  const { status: newStatus } = req.body;

  if (!isValidPositiveInt(orderId)) {
    throw new AppError('Gecerli bir siparis id gerekli.', 400);
  }
  if (!Object.values(OrderStatus).includes(newStatus)) {
    throw new AppError(`Gecersiz status. Gecerli degerler: ${Object.values(OrderStatus).join(', ')}`, 400);
  }

  const existingOrder = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: { include: { modifiers: true } } },
  });
  if (!existingOrder) {
    throw new AppError('Siparis bulunamadi.', 404);
  }

  const allowedNext = ALLOWED_TRANSITIONS[existingOrder.status];
  if (!allowedNext.includes(newStatus)) {
    throw new AppError(
      `${existingOrder.status} durumundaki bir siparis ${newStatus} durumuna gecemez.`,
      400
    );
  }

  const updatedOrder = await prisma.$transaction(async (tx) => {
    // Optimistic concurrency (CAS): sadece siparis hala biraz once okudugumuz
    // durumdaysa guncelle. Baska bir istek araya girip durumu degistirmisse
    // count 0 doner - stogun yanlislikla iki kez geri eklenmesini onler.
    const { count } = await tx.order.updateMany({
      where: { id: orderId, status: existingOrder.status },
      data: { status: newStatus },
    });

    if (count === 0) {
      throw new AppError(
        'Siparis durumu bu istek hazirlanirken baska bir islem tarafindan degistirildi. Guncel durumu kontrol edip tekrar deneyin.',
        409
      );
    }

    if (newStatus === OrderStatus.CANCELLED) {
      // Iptal edilen siparisin urunlerine ait BOM'u hesaplayip dusulen
      // stogu geri ekliyoruz. isActive filtresi YOK: urun sonradan pasife
      // alinmis olsa bile recetesi hala gecerlidir, stok geri eklenmeli.
      const productIds = [...new Set(existingOrder.items.map((i) => i.productId))];
      const products = await tx.product.findMany({
        where: { id: { in: productIds } },
        include: {
          ingredients: true,
          variants: { include: { ingredients: true } },
          modifiers: { include: { ingredients: true } },
        },
      });
      const productMap = new Map(products.map((p) => [p.id, p]));
      const variantMap = new Map(products.flatMap((p) => p.variants).map((v) => [v.id, v]));
      const modifierMap = new Map(products.flatMap((p) => p.modifiers).map((m) => [m.id, m]));

      // existingOrder.items DB'den geldigi icin modifierIds degil, iliski
      // tablosu uzerinden 'modifiers' (OrderItemModifier[]) tasiyor -
      // aggregateIngredientUsage'in bekledigi sekle (modifierIds dizisi)
      // ceviriyoruz.
      const itemsForRestore = existingOrder.items.map((item) => ({
        ...item,
        modifierIds: item.modifiers.map((m) => m.modifierId),
      }));
      const restoredByIngredient = aggregateIngredientUsage(itemsForRestore, productMap, variantMap, modifierMap);
      const ingredientIds = [...restoredByIngredient.keys()].sort((a, b) => a - b);

      for (const ingredientId of ingredientIds) {
        const amount = restoredByIngredient.get(ingredientId);

        // Pozitif delta oldugu icin adjustIngredientStock her zaman basarili
        // olur (stok asla negatife dusme riski tasimaz), ama ayni ortak
        // fonksiyonu kullanmak kodu tutarli ve tek yerden yonetilebilir tutar.
        await adjustIngredientStock(tx, ingredientId, amount);

        await tx.stockTransaction.create({
          data: { ingredientId, changeAmount: amount, reason: StockReason.CANCELLATION_REVERSAL },
        });
      }

      // Siparis olusturulurken fatura hemen PAID kesiliyordu (pesin odeme
      // modeli). Siparis iptal edildiginde alinan para iade edilmis sayilir,
      // bu yuzden faturayi da ayni transaction icinde REFUNDED yapiyoruz.
      // Bu siparisin her zaman bir faturasi vardir (ikisi ayni transaction'da
      // birlikte olusturulur), o yuzden ekstra bir "bulunamadi" kontrolune
      // gerek yok.
      await tx.invoice.update({
        where: { orderId },
        data: { status: InvoiceStatus.REFUNDED },
      });
    }

    return tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: ORDER_DETAIL_INCLUDE,
    });
  });

  return res.status(200).json({ order: updatedOrder });
});

const listOrders = asyncHandler(async (req, res) => {
  const { status } = req.query;

  // take icin ust sinir: birisi take=999999 gonderse bile sunucuyu
  // asiri yuklememesi icin 100 ile sinirliyoruz.
  const take = Math.min(Math.max(Number(req.query.take) || 20, 1), 100);
  const skip = Math.max(Number(req.query.skip) || 0, 0);

  const where = {};
  if (status !== undefined) {
    if (!Object.values(OrderStatus).includes(status)) {
      throw new AppError(`Gecersiz status filtresi. Gecerli degerler: ${Object.values(OrderStatus).join(', ')}`, 400);
    }
    where.status = status;
  }

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      include: ORDER_DETAIL_INCLUDE,
      // createdAt degil updatedAt'e gore siraliyoruz: dokunulmamis (orn.
      // PENDING) bir siparis icin ikisi ayni sayilir, ama durumu degismis
      // (orn. yeni COMPLETED olmus) bir siparis icin "en son ne zaman
      // ilerledi" bilgisini verir - mutfak ekraninin "son tamamlananlar"
      // listesi buna ihtiyac duyuyor.
      orderBy: { updatedAt: 'desc' },
      take,
      skip,
    }),
    prisma.order.count({ where }),
  ]);

  return res.status(200).json({ orders, total, take, skip });
});

const getOrder = asyncHandler(async (req, res) => {
  const orderId = Number(req.params.id);
  if (!isValidPositiveInt(orderId)) {
    throw new AppError('Gecerli bir siparis id gerekli.', 400);
  }

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: ORDER_DETAIL_INCLUDE,
  });
  if (!order) {
    throw new AppError('Siparis bulunamadi.', 404);
  }

  return res.status(200).json({ order });
});

module.exports = { createOrder, updateOrderStatus, listOrders, getOrder };

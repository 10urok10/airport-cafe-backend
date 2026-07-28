// Bir malzemenin stogunu atomik ve concurrency-guvenli sekilde degistirir.
// delta pozitifse (restock/iptal geri yuklemesi) her zaman basarili olur.
// delta negatifse (satis/fire), WHERE kosulu stogun sifirin altina
// dusmesini engeller - Postgres bu UPDATE'i bolunemez tek islem olarak
// yurutur, ayni malzemeye es zamanli iki degisiklik birbirini bekler.
// Basarisiz olursa (yetersiz stok) null doner.
async function adjustIngredientStock(tx, ingredientId, delta) {
  const rows = await tx.$queryRaw`
    UPDATE ingredients
    SET stock_quantity = stock_quantity + ${delta}
    WHERE id = ${ingredientId} AND stock_quantity + ${delta} >= 0
    RETURNING id, name, stock_quantity, min_stock_threshold
  `;
  return rows[0] || null;
}

module.exports = { adjustIngredientStock };

const express = require('express');
const { Role } = require('@prisma/client');
const {
  listIngredients,
  createIngredient,
  createStockAdjustment,
  updateIngredient,
} = require('../controllers/ingredientController');
const requireRole = require('../middlewares/requireRole');

const router = express.Router();

// authMiddleware bu router'a app.js'te toplu olarak uygulaniyor (tum
// personele acik). POST (yeni malzeme) ve PATCH ise ek olarak
// requireRole(ADMIN) ile korunuyor - malzeme tanimini degistirmek gunluk
// stok islemlerinden farkli, idari bir islem.
router.get('/', listIngredients);
router.post('/', requireRole(Role.ADMIN), createIngredient);
router.post('/:id/stock-adjustments', createStockAdjustment);
router.patch('/:id', requireRole(Role.ADMIN), updateIngredient);

module.exports = router;

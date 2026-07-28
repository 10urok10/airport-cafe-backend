const express = require('express');
const { Role } = require('@prisma/client');
const {
  createProduct,
  listProducts,
  getProduct,
  updateProduct,
  upsertProductIngredient,
  removeProductIngredient,
} = require('../controllers/productController');
const authMiddleware = require('../middlewares/authMiddleware');
const requireRole = require('../middlewares/requireRole');

const router = express.Router();

// Menuyu goruntuleme: tum giris yapmis personele acik, rol farki yok.
router.get('/', authMiddleware, listProducts);
router.get('/:id', authMiddleware, getProduct);

// Sira onemli: once kimlik dogrulama (authMiddleware), sonra rol kontrolu
// (requireRole). req.user olmadan requireRole anlamsizdir.
router.post('/', authMiddleware, requireRole(Role.ADMIN), createProduct);
router.patch('/:id', authMiddleware, requireRole(Role.ADMIN), updateProduct);
router.post('/:id/ingredients', authMiddleware, requireRole(Role.ADMIN), upsertProductIngredient);
router.delete('/:id/ingredients/:ingredientId', authMiddleware, requireRole(Role.ADMIN), removeProductIngredient);

module.exports = router;

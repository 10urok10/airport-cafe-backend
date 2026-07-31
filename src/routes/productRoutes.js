const express = require('express');
const { Role } = require('@prisma/client');
const {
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
  createModifier,
  updateModifier,
  deleteModifier,
  upsertModifierIngredient,
  removeModifierIngredient,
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

router.post('/:id/variants', authMiddleware, requireRole(Role.ADMIN), createVariant);
router.patch('/:id/variants/:variantId', authMiddleware, requireRole(Role.ADMIN), updateVariant);
router.delete('/:id/variants/:variantId', authMiddleware, requireRole(Role.ADMIN), deleteVariant);
router.post('/:id/variants/:variantId/ingredients', authMiddleware, requireRole(Role.ADMIN), upsertVariantIngredient);
router.delete(
  '/:id/variants/:variantId/ingredients/:ingredientId',
  authMiddleware,
  requireRole(Role.ADMIN),
  removeVariantIngredient
);

router.post('/:id/modifiers', authMiddleware, requireRole(Role.ADMIN), createModifier);
router.patch('/:id/modifiers/:modifierId', authMiddleware, requireRole(Role.ADMIN), updateModifier);
router.delete('/:id/modifiers/:modifierId', authMiddleware, requireRole(Role.ADMIN), deleteModifier);
router.post('/:id/modifiers/:modifierId/ingredients', authMiddleware, requireRole(Role.ADMIN), upsertModifierIngredient);
router.delete(
  '/:id/modifiers/:modifierId/ingredients/:ingredientId',
  authMiddleware,
  requireRole(Role.ADMIN),
  removeModifierIngredient
);

module.exports = router;

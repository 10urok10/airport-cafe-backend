const express = require('express');
const { Role } = require('@prisma/client');
const { getDailySummary, getProductMargins } = require('../controllers/reportController');
const authMiddleware = require('../middlewares/authMiddleware');
const requireRole = require('../middlewares/requireRole');

const router = express.Router();

// Finansal raporlar - sadece ADMIN. Gunluk operasyon (siparis alma, stok
// duzeltme) BARISTA'ya acik kalirken, ciro/maliyet/kar bilgisi yonetime ozel.
router.get('/daily-summary', authMiddleware, requireRole(Role.ADMIN), getDailySummary);
router.get('/product-margins', authMiddleware, requireRole(Role.ADMIN), getProductMargins);

module.exports = router;

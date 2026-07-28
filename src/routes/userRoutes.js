const express = require('express');
const { Role } = require('@prisma/client');
const { listUsers, createUser, updateUser } = require('../controllers/userController');
const authMiddleware = require('../middlewares/authMiddleware');
const requireRole = require('../middlewares/requireRole');

const router = express.Router();

// Personel yonetimi hassas bir islem - hepsi sadece ADMIN'e acik.
router.get('/', authMiddleware, requireRole(Role.ADMIN), listUsers);
router.post('/', authMiddleware, requireRole(Role.ADMIN), createUser);
router.patch('/:id', authMiddleware, requireRole(Role.ADMIN), updateUser);

module.exports = router;

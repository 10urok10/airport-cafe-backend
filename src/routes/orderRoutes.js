const express = require('express');
const { createOrder, updateOrderStatus, listOrders, getOrder } = require('../controllers/orderController');

const router = express.Router();

router.get('/', listOrders);
router.get('/:id', getOrder);
router.post('/', createOrder);
router.patch('/:id/status', updateOrderStatus);

module.exports = router;

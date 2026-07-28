const express = require('express');
const cors = require('cors');
const prisma = require('./lib/prisma');
const authRoutes = require('./routes/authRoutes');
const orderRoutes = require('./routes/orderRoutes');
const productRoutes = require('./routes/productRoutes');
const ingredientRoutes = require('./routes/ingredientRoutes');
const userRoutes = require('./routes/userRoutes');
const reportRoutes = require('./routes/reportRoutes');
const authMiddleware = require('./middlewares/authMiddleware');
const { errorHandler, notFoundHandler } = require('./middlewares/errorHandler');

const app = express();

app.use(cors());
app.use(express.json());

// Sadece "process ayakta mi" degil, "veritabanina gercekten ulasabiliyor
// muyum" sorusunu da cevaplar. Container orkestrasyon araclari (Docker/K8s)
// bu ayrimi trafik yonlendirme kararlari icin kullanir - DB'siz bir process
// "saglikli" sayilmamali.
app.get('/health', async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return res.status(200).json({ status: 'ok', database: 'connected' });
  } catch (err) {
    return res.status(503).json({ status: 'error', database: 'disconnected' });
  }
});

// /auth herkese acik (giris yapmak icin token'a ihtiyac olamaz).
app.use('/auth', authRoutes);

// /orders altindaki tum route'lar once authMiddleware'den gecer;
// gecerli bir Bearer token yoksa controller'a hic ulasilmaz.
app.use('/orders', authMiddleware, orderRoutes);

// /products: koruma route seviyesinde tanimli (bkz. productRoutes.js).
app.use('/products', productRoutes);

// /ingredients: stok goruntuleme, tum personele acik (sadece giris sarti).
app.use('/ingredients', authMiddleware, ingredientRoutes);

// /users: koruma route seviyesinde tanimli (bkz. userRoutes.js) - hepsi ADMIN.
app.use('/users', userRoutes);

// /reports: koruma route seviyesinde tanimli (bkz. reportRoutes.js) - ADMIN.
app.use('/reports', reportRoutes);

// Sirali onemli: once route'lar, sonra 404, en sonda hata yakalayici.
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;

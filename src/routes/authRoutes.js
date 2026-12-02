const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { login, me } = require('../controllers/authController');
const { protect, authorize } = require('../middleware/auth');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many login attempts'
  }
});

router.post('/login', loginLimiter, login);
router.get('/me', protect, me);

router.get(
  '/admin-check',
  protect,
  authorize('SUPER_ADMIN'),
  (req, res) => {
    res.json({
      success: true,
      role: req.user.role
    });
  }
);

module.exports = router;
const jwt = require('jsonwebtoken');
const User = require('../models/User');

async function login(req, res, next) {
  try {
    const { email, password } = req.body || {};

    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      email.length > 254 ||
      Buffer.byteLength(password, 'utf8') > 72 ||
      !email.trim() ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: 'Valid email and password required'
      });
    }

    const user = await User.findOne({
      email: email.trim().toLowerCase()
    }).select('+password');

    if (
      !user ||
      !user.isActive ||
      !(await user.comparePassword(password))
    ) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    const token = jwt.sign(
      { tv: user.tokenVersion || 0 },
      process.env.JWT_SECRET,
      {
        subject: user._id.toString(),
        algorithm: 'HS256',
        expiresIn: process.env.JWT_EXPIRES_IN || '2h',
        issuer: 'nomads-api',
        audience: 'nomads-admin'
      }
    );

    user.lastLogin = new Date();
    await user.save();

    res.set('Cache-Control', 'no-store');

    res.json({
      success: true,
      token,
      user: user.toJSON()
    });
  } catch (error) {
    next(error);
  }
}

function me(req, res) {
  res.set('Cache-Control', 'no-store');

  res.json({
    success: true,
    user: req.user.toJSON()
  });
}

module.exports = { login, me };
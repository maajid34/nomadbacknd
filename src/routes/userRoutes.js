const express = require('express');

const User = require('../models/User');
const { protect, authorize } = require('../middleware/auth');

const router = express.Router();
const admin = authorize('SUPER_ADMIN');

function fail(res, status, message) {
  return res.status(status).json({
    success: false,
    message
  });
}

function validId(value) {
  return /^[a-f0-9]{24}$/i.test(value || '');
}

function validEmail(value) {
  return typeof value === 'string' &&
    value.length <= 254 &&
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
}

function validPassword(value) {
  return typeof value === 'string' &&
    value.length >= 12 &&
    Buffer.byteLength(value, 'utf8') <= 72;
}

function validName(value) {
  return typeof value === 'string' &&
    value.trim().length >= 2 &&
    value.trim().length <= 100;
}

function editableRole(role) {
  return ['ADMIN', 'EDITOR', 'VIEWER'].includes(role);
}

function validBody(body, fields) {
  return body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    Object.keys(body).every(key => fields.includes(key));
}

router.get('/admin/users', protect, admin, async (req, res) => {
  const page = Math.min(10000,
    Math.max(1, parseInt(req.query.page, 10) || 1));

  const limit = Math.min(100,
    Math.max(1, parseInt(req.query.limit, 10) || 20));

  const filter = {};

  if (['SUPER_ADMIN', 'ADMIN', 'EDITOR', 'VIEWER']
      .includes(req.query.role)) {
    filter.role = req.query.role;
  }

  if (typeof req.query.search === 'string') {
    const search = req.query.search.slice(0, 100)
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    filter.$or = [
      { name: { $regex: search, $options: 'i' } },
      { email: { $regex: search, $options: 'i' } }
    ];
  }

  const [data, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),

    User.countDocuments(filter)
  ]);

  res.json({
    success: true,
    data,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit)
    }
  });
});

router.get('/admin/users/:id', protect, admin, async (req, res) => {
  if (!validId(req.params.id)) {
    return fail(res, 400, 'Invalid user ID');
  }

  const data = await User.findById(req.params.id);

  if (!data) {
    return fail(res, 404, 'User not found');
  }

  res.json({ success: true, data });
});

router.post('/admin/users', protect, admin, async (req, res) => {
  const body = req.body || {};

  if (!validBody(body, [
    'name', 'email', 'password', 'role'
  ])) {
    return fail(res, 400, 'Unsupported user fields');
  }

  const {
    name, email, password, role
  } = body;

  if (
    !validName(name) ||
    !validEmail(email) ||
    !validPassword(password) ||
    !['SUPER_ADMIN', 'ADMIN', 'EDITOR', 'VIEWER'].includes(role)
  ) {
    return fail(res, 400, 'Invalid user information');
  }

  try {
    const data = await User.create({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      password,
      role,
      isActive: true
    });

    res.status(201).json({
      success: true,
      data
    });

  } catch (error) {
    if (error.code === 11000) {
      return fail(res, 409, 'Email already registered');
    }

    if (error.name === 'ValidationError') {
      return fail(res, 400, 'Invalid user information');
    }

    throw error;
  }
});

router.patch('/admin/users/:id', protect, admin, async (req, res) => {
  if (!validId(req.params.id)) {
    return fail(res, 400, 'Invalid user ID');
  }

  const user = await User.findById(req.params.id);

  if (!user) {
    return fail(res, 404, 'User not found');
  }

  if (user.role === 'SUPER_ADMIN') {
    return fail(res, 403, 'Super Admin account protected');
  }

  const body = req.body || {};

  if (!validBody(body, [
    'name', 'email', 'role', 'isActive'
  ])) {
    return fail(res, 400, 'Unsupported user fields');
  }

  if ('name' in body && !validName(body.name)) {
    return fail(res, 400, 'Invalid name');
  }

  if ('email' in body && !validEmail(body.email)) {
    return fail(res, 400, 'Invalid email');
  }

  if ('role' in body && !editableRole(body.role)) {
    return fail(res, 400, 'Invalid role');
  }

  if ('isActive' in body &&
      typeof body.isActive !== 'boolean') {
    return fail(res, 400, 'Invalid account status');
  }

  let invalidate = false;

  for (const key of Object.keys(body)) {
    if (key === 'email') {
      body.email = body.email.trim().toLowerCase();
    }

    if (['role', 'email', 'isActive'].includes(key) &&
        user[key] !== body[key]) {
      invalidate = true;
    }

    user[key] = body[key];
  }

  if (invalidate) {
    user.tokenVersion = (user.tokenVersion || 0) + 1;
  }

  try {
    await user.save();

    res.json({
      success: true,
      data: user
    });

  } catch (error) {
    if (error.code === 11000) {
      return fail(res, 409, 'Email already registered');
    }

    throw error;
  }
});

router.post(
  '/admin/users/:id/reset-password',
  protect,
  admin,
  async (req, res) => {
    if (!validId(req.params.id)) {
      return fail(res, 400, 'Invalid user ID');
    }

    const password = req.body?.newPassword;

    if (!validPassword(password)) {
      return fail(res, 400, 'Invalid new password');
    }

    const user = await User.findById(req.params.id)
      .select('+password');

    if (!user) {
      return fail(res, 404, 'User not found');
    }

    if (user.role === 'SUPER_ADMIN') {
      return fail(res, 403, 'Super Admin account protected');
    }

    user.password = password;
    user.tokenVersion = (user.tokenVersion || 0) + 1;

    await user.save();

    res.json({
      success: true,
      message: 'Password reset successfully'
    });
  }
);

router.post(
  '/auth/change-password',
  protect,
  async (req, res) => {
    const {
      currentPassword,
      newPassword
    } = req.body || {};

    if (
      typeof currentPassword !== 'string' ||
      Buffer.byteLength(currentPassword, 'utf8') > 72 ||
      !validPassword(newPassword) ||
      currentPassword === newPassword
    ) {
      return fail(res, 400, 'Invalid password information');
    }

    const user = await User.findById(req.user._id)
      .select('+password');

    if (!user ||
        !(await user.comparePassword(currentPassword))) {
      return fail(res, 400, 'Incorrect current password');
    }

    user.password = newPassword;
    user.tokenVersion = (user.tokenVersion || 0) + 1;

    await user.save();

    res.json({
      success: true,
      message: 'Password changed. Please log in again.'
    });
  }
);

module.exports = router;
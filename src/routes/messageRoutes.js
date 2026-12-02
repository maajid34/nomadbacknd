const express = require('express');
const { rateLimit } = require('express-rate-limit');

const Message = require('../models/Message');
const { protect, authorize } = require('../middleware/auth');

const router = express.Router();
const access = authorize('SUPER_ADMIN', 'ADMIN', 'EDITOR');

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false
});

function invalid(res) {
  return res.status(400).json({
    success: false,
    message: 'Invalid message data'
  });
}

router.post('/public/contact', limiter, async (req, res) => {
  const body = req.body || {};

  if (body.website) {
    return res.status(201).json({
      success: true,
      message: 'Message received'
    });
  }

  const fields = ['fullName', 'email', 'topic', 'message'];

  if (fields.some(key =>
    typeof body[key] !== 'string' || !body[key].trim()
  )) {
    return invalid(res);
  }

  try {
    await Message.create(Object.fromEntries(
      fields.map(key => [key, body[key].trim()])
    ));

    res.status(201).json({
      success: true,
      message: 'Your message has been received'
    });
  } catch (error) {
    if (error.name === 'ValidationError') return invalid(res);
    throw error;
  }
});

router.get('/admin/messages', protect, access, async (req, res) => {
  const page = Math.min(10000,
    Math.max(1, parseInt(req.query.page, 10) || 1));

  const limit = Math.min(100,
    Math.max(1, parseInt(req.query.limit, 10) || 20));

  const filter = {};

  if (['UNREAD', 'READ', 'REPLIED', 'ARCHIVED']
      .includes(req.query.status)) {
    filter.status = req.query.status;
  }

  const [data, total, unread] = await Promise.all([
    Message.find(filter).sort({ createdAt: -1 })
      .skip((page - 1) * limit).limit(limit),
    Message.countDocuments(filter),
    Message.countDocuments({ status: 'UNREAD' })
  ]);

  res.json({
    success: true,
    data,
    unread,
    pagination: {
      page, limit, total,
      pages: Math.ceil(total / limit)
    }
  });
});

router.patch('/admin/messages/:id', protect, access, async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
    return invalid(res);
  }

  const body = req.body || {};

  if (Object.keys(body).some(key =>
    !['status', 'adminNote'].includes(key) ||
    typeof body[key] !== 'string'
  )) {
    return invalid(res);
  }

  try {
    const data = await Message.findByIdAndUpdate(
      req.params.id,
      { $set: body },
      {
        returnDocument: 'after',
        runValidators: true
      }
    );

    if (!data) {
      return res.status(404).json({
        success: false,
        message: 'Message not found'
      });
    }

    res.json({ success: true, data });
  } catch (error) {
    if (['ValidationError', 'CastError'].includes(error.name)) {
      return invalid(res);
    }

    throw error;
  }
});

module.exports = router;
const express = require('express');
const ActivityLog = require('../models/ActivityLog');
const { protect, authorize } = require('../middleware/auth');

const router = express.Router();

router.get(
  '/admin/activity-logs',
  protect,
  authorize('SUPER_ADMIN', 'ADMIN'),
  async (req, res) => {
    const page = Math.min(10000,
      Math.max(1, parseInt(req.query.page, 10) || 1));

    const limit = Math.min(100,
      Math.max(1, parseInt(req.query.limit, 10) || 50));

    const [data, total] = await Promise.all([
      ActivityLog.find()
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('user', 'name email role'),
      ActivityLog.countDocuments()
    ]);

    res.json({
      success: true,
      data,
      pagination: {
        page, limit, total,
        pages: Math.ceil(total / limit)
      }
    });
  }
);

module.exports = router;
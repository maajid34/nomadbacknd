const express = require('express');

const Program = require('../models/Program');
const Project = require('../models/Project');
const News = require('../models/News');
const Location = require('../models/Location');
const Media = require('../models/Media');
const Message = require('../models/Message');
const User = require('../models/User');
const ActivityLog = require('../models/ActivityLog');

const { protect } = require('../middleware/auth');

const router = express.Router();

async function contentStats(Model) {
  const [total, published, draft] = await Promise.all([
    Model.countDocuments(),
    Model.countDocuments({ status: 'PUBLISHED' }),
    Model.countDocuments({ status: 'DRAFT' })
  ]);

  return {
    total,
    published,
    draft
  };
}

router.get('/admin/dashboard', protect, async (req, res) => {
  const [
    programs,
    projects,
    news,
    locations,
    completedProjects,
    ongoingProjects,
    plannedProjects
  ] = await Promise.all([
    contentStats(Program),
    contentStats(Project),
    contentStats(News),
    contentStats(Location),
    Project.countDocuments({ projectStatus: 'COMPLETED' }),
    Project.countDocuments({ projectStatus: 'ONGOING' }),
    Project.countDocuments({ projectStatus: 'PLANNED' })
  ]);

  const data = {
    content: {
      programs,
      projects,
      news,
      locations
    },

    projectStatus: {
      completed: completedProjects,
      ongoing: ongoingProjects,
      planned: plannedProjects
    }
  };

  if (req.user.role !== 'VIEWER') {
    const [
      images,
      documents,
      videos,
      unreadMessages,
      totalMessages
    ] = await Promise.all([
      Media.countDocuments({
        archived: false, mediaType: 'IMAGE'
      }),
      Media.countDocuments({
        archived: false, mediaType: 'DOCUMENT'
      }),
      Media.countDocuments({
        archived: false, mediaType: 'VIDEO'
      }),
      Message.countDocuments({ status: 'UNREAD' }),
      Message.countDocuments({
        status: { $ne: 'ARCHIVED' }
      })
    ]);

    data.media = {
      images,
      documents,
      videos,
      total: images + documents + videos
    };

    data.messages = {
      unread: unreadMessages,
      total: totalMessages
    };
  }

  if (req.user.role === 'SUPER_ADMIN') {
    const [
      totalUsers,
      activeUsers,
      recentActivities
    ] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ isActive: true }),
      ActivityLog.find()
        .sort({ createdAt: -1 })
        .limit(10)
        .populate('user', 'name role')
    ]);

    data.users = {
      total: totalUsers,
      active: activeUsers,
      inactive: totalUsers - activeUsers
    };

    data.recentActivities = recentActivities;
  }

  res.json({
    success: true,
    data
  });
});

module.exports = router;
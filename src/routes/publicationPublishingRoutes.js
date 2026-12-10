
'use strict';

// NOMADS_PUBLICATIONS_PUBLISHING_ROUTES_V1

const express = require('express');

const controller = require(
  '../controllers/publicationPublishingController'
);

const {
  protect,
  authorize
} = require('../middleware/auth');

const router = express.Router();

const admin = authorize(
  'SUPER_ADMIN',
  'ADMIN'
);

router.post(
  '/admin/publications/:id/publish',
  protect,
  admin,
  controller.publish
);

router.post(
  '/admin/publications/:id/unpublish',
  protect,
  admin,
  controller.unpublish
);

module.exports = router;

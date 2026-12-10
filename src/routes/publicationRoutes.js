
'use strict';

// NOMADS_PUBLICATIONS_ROUTES_V2

const express = require('express');

const controller = require(
  '../controllers/publicationController'
);

const {
  protect,
  authorize
} = require('../middleware/auth');

const router = express.Router();

const editor = authorize(
  'SUPER_ADMIN',
  'ADMIN',
  'EDITOR'
);

const admin = authorize(
  'SUPER_ADMIN',
  'ADMIN'
);

router.get(
  '/admin/publications',
  protect,
  controller.listAdmin
);

router.get(
  '/admin/publications/:id',
  protect,
  controller.getAdmin
);

router.post(
  '/admin/publications',
  protect,
  editor,
  controller.create
);

router.patch(
  '/admin/publications/:id',
  protect,
  editor,
  controller.update
);

router.post(
  '/admin/publications/:id/archive',
  protect,
  admin,
  controller.archive
);

module.exports = router;

const express = require('express');

const {
  protect,
  authorize
} = require('../middleware/auth');

const controller = require(
  '../controllers/contentController'
);

const router = express.Router();

const modules = [
  {
    path: 'home',
    Model: require('../models/HomeContent'),
    singleton: true
  },
  {
    path: 'about',
    Model: require('../models/AboutContent'),
    singleton: true
  },
  {
    path: 'programs',
    Model: require('../models/Program')
  },
  {
    path: 'projects',
    Model: require('../models/Project')
  },
  {
    path: 'news',
    Model: require('../models/News')
  },
  {
    path: 'locations',
    Model: require('../models/Location')
  },
  {
    path: 'settings',
    Model: require('../models/WebsiteSettings'),
    singleton: true,
    adminOnly: true
  }
];

for (const item of modules) {
  const {
    path,
    Model,
    singleton,
    adminOnly
  } = item;

  const c = controller(Model, {
    singleton: Boolean(singleton),
    slugEnabled: !singleton
  });

  const publicPath = '/public/' + path;
  const adminPath = '/admin/' + path;

  const writeAccess = adminOnly
    ? authorize('SUPER_ADMIN')
    : authorize('SUPER_ADMIN', 'ADMIN', 'EDITOR');

  router.get(
    publicPath,
    c.listPublic
  );

  if (!singleton) {
    router.get(
      publicPath + '/:slug',
      c.getPublic
    );
  }

  router.get(
    adminPath,
    protect,
    c.listAdmin
  );

  if (singleton) {
    router.patch(
      adminPath,
      protect,
      writeAccess,
      c.update
    );
  } else {
    router.get(
      adminPath + '/:id',
      protect,
      c.getAdmin
    );

    router.post(
      adminPath,
      protect,
      writeAccess,
      c.create
    );

    router.patch(
      adminPath + '/:id',
      protect,
      writeAccess,
      c.update
    );

    router.delete(
      adminPath + '/:id',
      protect,
      authorize('SUPER_ADMIN', 'ADMIN'),
      c.remove
    );
  }
}

module.exports = router;
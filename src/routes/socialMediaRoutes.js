const express = require('express');

const SocialMedia = require('../models/SocialMedia');

const { authorize } = require('../middleware/auth');

const router = express.Router();

const platforms = {
  facebook: ['facebook.com', 'fb.com'],
  instagram: ['instagram.com'],
  linkedin: ['linkedin.com'],
  twitter: ['x.com', 'twitter.com'],
  youtube: ['youtube.com', 'youtu.be'],
  tiktok: ['tiktok.com']
};

function fields(record) {
  return Object.fromEntries(
    Object.keys(platforms).map(key => [
      key,
      record?.[key] || ''
    ])
  );
}

function validateLink(value, platform) {
  if (typeof value !== 'string') {
    throw new Error('Invalid URL value');
  }

  const input = value.trim();

  if (!input) return '';

  if (input.length > 2048) {
    throw new Error('URL is too long');
  }

  let url;

  try {
    url = new URL(input);
  } catch {
    throw new Error(`Invalid ${platform} URL`);
  }

  const hostname = url.hostname.toLowerCase();

  const permitted = platforms[platform].some(
    domain =>
      hostname === domain ||
      hostname.endsWith('.' + domain)
  );

  if (
    url.protocol !== 'https:' ||
    !permitted ||
    url.username ||
    url.password ||
    url.port
  ) {
    throw new Error(
      `Enter a valid HTTPS ${platform} link`
    );
  }

  return url.href;
}

async function getLinks(req, res, next) {
  try {
    const record = await SocialMedia
      .findOne({ key: 'main' })
      .lean();

    res.set('Cache-Control', 'no-store');

    return res.json({
      success: true,
      data: fields(record)
    });

  } catch (error) {
    console.error(
      '[SOCIAL MEDIA GET]',
      error.name,
      error.message
    );

    next(error);
  }
}

router.get(
  '/public/social-media',
  getLinks
);

router.get(
  '/admin/social-media',
  authorize('SUPER_ADMIN', 'ADMIN'),
  getLinks
);

router.patch(
  '/admin/social-media',
  authorize('SUPER_ADMIN', 'ADMIN'),

  async (req, res, next) => {
    const updates = {};

    try {
      if (
        !req.body ||
        typeof req.body !== 'object' ||
        Array.isArray(req.body)
      ) {
        throw new Error('Invalid request body');
      }

      const keys = Object.keys(req.body);

      if (!keys.length) {
        throw new Error('No links supplied');
      }

      for (const key of keys) {
        if (!Object.hasOwn(platforms, key)) {
          throw new Error(`Unsupported field: ${key}`);
        }

        updates[key] = validateLink(
          req.body[key], key
        );
      }

    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error.message
      });
    }

    try {
      const record = await SocialMedia.findOneAndUpdate(
        { key: 'main' },
        {
          $set: {
            ...updates,
            updatedBy: req.user._id
          }
        },
        {
          upsert: true,
          returnDocument: 'after',
          runValidators: true,
          setDefaultsOnInsert: true
        }
      );

      return res.json({
        success: true,
        data: fields(record),
        message: 'Social media links saved'
      });

    } catch (error) {
      console.error(
        '[SOCIAL MEDIA UPDATE]',
        error.name,
        error.message
      );

      next(error);
    }
  }
);

module.exports = router;
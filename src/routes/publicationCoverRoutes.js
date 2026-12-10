
'use strict';

// NOMADS_PUBLICATION_COVER_ROUTES_V1

const express = require('express');
const multer = require('multer');
const { pipeline } = require('node:stream/promises');

const Publication = require(
  '../models/Publication'
);

const storage = require(
  '../services/publicationStorage'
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

const staff = authorize(
  'SUPER_ADMIN',
  'ADMIN',
  'EDITOR'
);

const upload = multer({

  storage: multer.memoryStorage(),

  limits: {

    fileSize: storage.MAX_COVER_SIZE,

    files: 1,

    fields: 0,

    parts: 2

  },

  fileFilter(req, file, callback) {

    if (file.mimetype !== 'image/webp') {

      const error =
        new Error('WebP image required');

      error.code = 'INVALID_COVER';

      return callback(error);
    }

    callback(null, true);
  }

}).single('file');

function fail(res, status, message) {

  return res.status(status).json({

    success: false,

    message
  });
}

function validId(value) {

  return typeof value === 'string' &&
    /^[a-f0-9]{24}$/i.test(value);
}

function validSlug(value) {

  return typeof value === 'string' &&
    value.length <= 180 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function parseCover(req, res, next) {

  upload(req, res, error => {

    if (!error) return next();

    if (error.code === 'LIMIT_FILE_SIZE') {

      return fail(
        res, 413,
        'Cover exceeds the 10 MB limit'
      );
    }

    return fail(
      res, 415,
      'Invalid cover upload'
    );
  });
}

async function requireDraft(req, res, next) {

  try {

    if (!validId(req.params.id)) {

      return fail(
        res, 400,
        'Invalid publication ID'
      );
    }

    if (!storage.isEnabled()) {

      return fail(
        res, 503,
        'Cover uploads are unavailable'
      );
    }

    if (
      req.get('X-Public-Cover-Approval') !== 'true'
    ) {

      return fail(
        res, 400,
        'Public cover approval is required'
      );
    }

    const record = await Publication.findById(
      req.params.id
    ).select('_id status');

    if (!record) {

      return fail(
        res, 404,
        'Publication not found'
      );
    }

    if (record.status !== 'DRAFT') {

      return fail(
        res, 409,
        'Only draft publication covers may be changed'
      );
    }

    next();

  } catch (error) {

    next(error);
  }
}

router.post(

  '/admin/publications/:id/cover',

  protect,

  admin,

  requireDraft,

  parseCover,

  async (req, res, next) => {

    let key;
    let writeAttempted = false;
    let committed = false;

    try {

      if (!req.file?.buffer) {

        return fail(
          res, 400,
          'Cover image required'
        );
      }

      let metadata;

      try {

        metadata = storage.validateCover(
          req.file.buffer
        );

        const { fileTypeFromBuffer } =
          await import('file-type');

        const detected =
          await fileTypeFromBuffer(
            req.file.buffer
          );

        if (detected?.mime !== 'image/webp') {

          throw new Error('Invalid image format');
        }

      } catch {

        return fail(
          res, 415,
          'Invalid WebP image'
        );
      }

      const current =
        await Publication.findOne({

          _id: req.params.id,

          status: 'DRAFT'

        }).select('+coverObjectKey');

      if (!current) {

        return fail(
          res, 409,
          'Publication is no longer a draft'
        );
      }

      const previous =
        current.coverObjectKey || null;

      key = storage.createCoverKey();

      await storage.uploadPublishedCover({

        key,

        buffer: req.file.buffer,

        visibility: 'PUBLIC'

      });

      if (!(await storage.objectExists(key))) {

        throw new Error(
          'Cover upload verification failed'
        );
      }

      writeAttempted = true;

      const updated =
        await Publication.findOneAndUpdate(

          {

            _id: current._id,

            status: 'DRAFT',

            updatedAt: current.updatedAt,

            coverObjectKey: previous

          },

          {

            $set: {

              coverObjectKey: key,

              coverUploaded: true,

              coverSize: metadata.size,

              updatedBy: req.user._id

            }

          },

          {

            returnDocument: 'after',

            runValidators: true
          }
        );

      if (!updated) {

        writeAttempted = false;

        return fail(
          res, 409,
          'Publication changed during upload. Please retry.'
        );
      }

      committed = true;

      if (previous && previous !== key) {

        try {

          if (!previous.startsWith(
            'publications/covers/'
          )) {

            throw new Error(
              'Invalid previous cover reference'
            );
          }

          await storage.deleteObject(previous);

        } catch {

          console.warn(
            '[PUBLICATIONS] Previous cover cleanup required'
          );
        }
      }

      return res.json({

        success: true,

        message: 'Publication cover saved',

        data: updated.toJSON()

      });

    } catch (error) {

      if (writeAttempted && !committed) {

        console.error(
          '[PUBLICATIONS] Cover upload recovery required'
        );

        return fail(
          res, 503,
          'Cover update interrupted. Refresh and contact an administrator.'
        );
      }

      next(error);

    } finally {

      if (
        key &&
        !committed &&
        !writeAttempted
      ) {

        try {

          await storage.deleteObject(key);

        } catch {

          console.warn(
            '[PUBLICATIONS] Unreferenced cover cleanup required'
          );
        }
      }

      if (req.file?.buffer) {
        req.file.buffer = null;
      }
    }
  }
);

function createCoverHandler(isPublic) {

  return async function coverHandler(req, res, next) {

    let object;

    try {

      const value = isPublic
        ? req.params.slug
        : req.params.id;

      if (
        isPublic
          ? !validSlug(value)
          : !validId(value)
      ) {

        return fail(
          res, 400,
          'Invalid publication reference'
        );
      }

      const filter = isPublic

        ? {
            slug: value,
            status: 'PUBLISHED'
          }

        : {
            _id: value
          };

      filter.coverUploaded = true;

      const record =
        await Publication.findOne(filter)
          .select('+coverObjectKey coverSize')
          .lean();

      if (!record?.coverObjectKey) {

        return fail(
          res, 404,
          'Publication cover not found'
        );
      }

      const key = record.coverObjectKey;

      storage.validateObjectKey(key);

      if (!key.startsWith(
        'publications/covers/'
      )) {

        return fail(
          res, 404,
          'Cover unavailable'
        );
      }

      object = await storage.getObject(key);

      if (

        !object.Body ||

        object.ContentType !== 'image/webp' ||

        object.ContentLength !== record.coverSize ||

        !Number.isSafeInteger(
          object.ContentLength
        ) ||

        object.ContentLength < 12 ||

        object.ContentLength > storage.MAX_COVER_SIZE

      ) {

        object.Body?.destroy?.();

        return fail(
          res, 503,
          'Cover verification failed'
        );
      }

      const exists = await Publication.exists({

        ...filter,

        coverObjectKey: key
      });

      if (!exists) {

        object.Body.destroy?.();

        return fail(
          res, 404,
          'Cover no longer available'
        );
      }

      res.set({

        'Content-Type': 'image/webp',

        'Content-Length':
          String(object.ContentLength),

        'Cache-Control': 'no-store',

        'X-Content-Type-Options': 'nosniff'

      });

      await pipeline(object.Body, res);

    } catch (error) {

      object?.Body?.destroy?.();

      if (res.headersSent || res.destroyed) {

        if (!res.destroyed) res.destroy();

        return;
      }

      if (

        error.name === 'NoSuchKey' ||

        error.name === 'NotFound' ||

        error.$metadata?.httpStatusCode === 404

      ) {

        return fail(
          res, 404,
          'Publication cover not found'
        );
      }

      next(error);
    }
  };
}

router.get(

  '/admin/publications/:id/cover',

  protect,

  staff,

  createCoverHandler(false)

);

router.get(

  '/public/publications/:slug/cover',

  createCoverHandler(true)

);

module.exports = router;

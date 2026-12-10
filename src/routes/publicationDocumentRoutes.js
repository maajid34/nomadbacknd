
'use strict';

// NOMADS_PUBLICATION_DOCUMENT_ACCESS_V1

const express = require('express');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');

const Publication = require(
  '../models/Publication'
);

const storage = require(
  '../services/publicationStorage'
);

const router = express.Router();

function validSlug(value) {
  return (
    typeof value === 'string' &&
    value.length <= 180 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  );
}

function documentFilename(value) {

  let name = String(
    value || 'publication'
  )
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/^[.-]+/, '')
    .slice(0, 140);

  if (!name) {
    name = 'publication';
  }

  if (!/\.pdf$/i.test(name)) {
    name += '.pdf';
  }

  return name;
}

function publicFilter(slug) {

  return {
    slug,
    status: 'PUBLISHED',
    'document.objectKey': {
      $type: 'string',
      $ne: ''
    }
  };
}

function fail(res, status, message) {

  return res.status(status).json({
    success: false,
    message
  });
}

function createHandler(mode, dependencies = {}) {

  const model = dependencies.model || Publication;
  const service = dependencies.storage || storage;

  return async function documentHandler(req, res, next) {

    let object;

    try {

      const slug = req.params.slug;

      res.set('Cache-Control', 'no-store');

      if (!validSlug(slug)) {

        return fail(
          res, 400,
          'Invalid publication reference'
        );
      }

      const record = await model.findOne(
        publicFilter(slug)
      ).select(
        'title document.originalName document.size ' +
        'document.mimeType +document.objectKey'
      ).lean();

      if (!record) {

        return fail(
          res, 404,
          'Publication not available'
        );
      }

      const document = record.document;
      const key = document?.objectKey;

      if (

        typeof key !== 'string' ||

        !key.startsWith(
          'publications/documents/'
        ) ||

        document.mimeType !== 'application/pdf' ||

        !Number.isSafeInteger(document.size) ||

        document.size < 1 ||

        document.size > service.MAX_PDF_SIZE

      ) {

        return fail(
          res, 503,
          'Publication document unavailable'
        );
      }

      service.validateObjectKey(key);

      object = await service.getObject(key);

      if (

        !object.Body ||

        object.ContentType !== 'application/pdf' ||

        object.ContentLength !== document.size ||

        object.ContentLength > service.MAX_PDF_SIZE

      ) {

        object.Body?.destroy?.();

        return fail(
          res, 503,
          'Publication document verification failed'
        );
      }

      // Check publication state again before releasing data.

      const stillPublished = await model.exists({
        ...publicFilter(slug),
        'document.objectKey': key
      });

      if (!stillPublished) {

        object.Body.destroy?.();

        return fail(
          res, 404,
          'Publication no longer available'
        );
      }

      const filename = documentFilename(
        document.originalName || record.title
      );

      const disposition =
        mode === 'preview'
          ? 'inline'
          : 'attachment';

      res.set({

        'Content-Type': 'application/pdf',

        'Content-Length':
          String(document.size),

        'Content-Disposition':
          disposition +
          '; filename="' +
          filename + '"',

        'X-Content-Type-Options':
          'nosniff',

        'X-Frame-Options':
          'DENY',

        'Content-Security-Policy':
          "default-src 'none'; sandbox; frame-ancestors 'none'",

        'Cache-Control':
          'no-store, max-age=0',

        'Referrer-Policy':
          'no-referrer'

      });

      let transferred = 0;

      const limiter = new Transform({

        transform(chunk, encoding, callback) {

          transferred += chunk.length;

          if (transferred > document.size) {

            return callback(
              new Error('PDF stream exceeds expected size')
            );
          }

          callback(null, chunk);
        },

        flush(callback) {

          if (transferred !== document.size) {

            return callback(
              new Error('Incomplete PDF stream')
            );
          }

          callback();
        }
      });

      res.status(200);

      await pipeline(
        object.Body,
        limiter,
        res
      );

    } catch (error) {

      object?.Body?.destroy?.();

      if (res.headersSent || res.destroyed) {

        if (!res.destroyed) {
          res.destroy();
        }

        return;
      }

      if (

        error.name === 'NoSuchKey' ||

        error.name === 'NotFound' ||

        error.$metadata?.httpStatusCode === 404

      ) {

        return fail(
          res, 404,
          'Publication document not found'
        );
      }

      next(error);
    }
  };
}

router.get(

  '/public/publications/:slug/preview',

  createHandler('preview')

);

router.get(

  '/public/publications/:slug/download',

  createHandler('download')

);

router.validSlug = validSlug;
router.documentFilename = documentFilename;
router.publicFilter = publicFilter;
router.createHandler = createHandler;

module.exports = router;

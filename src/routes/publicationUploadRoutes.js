
'use strict';

// NOMADS_PUBLICATIONS_UPLOAD_API_V1

const express = require('express');
const multer = require('multer');
const path = require('node:path');

const Publication = require('../models/Publication');

const storage = require(
  '../services/publicationStorage'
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

const upload = multer({

  storage: multer.memoryStorage(),

  limits: {
    fileSize: storage.MAX_PDF_SIZE,
    files: 1,
    fields: 0,
    parts: 1
  },

  fileFilter(req, file, callback) {

    const valid =
      file.mimetype === 'application/pdf' &&
      path.extname(
        file.originalname || ''
      ).toLowerCase() === '.pdf';

    if (!valid) {

      const error =
        new Error('Only PDF documents are accepted');

      error.code = 'INVALID_PDF_TYPE';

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

function validId(id) {

  return (
    typeof id === 'string' &&
    /^[a-f0-9]{24}$/i.test(id)
  );
}

function safeFilename(value) {

  return path.basename(
    String(value || 'publication.pdf')
      .replace(/\\/g, '/')
  )
    .replace(/[\x00-\x1f\x7f]/g, '')
    .slice(0, 255) ||
    'publication.pdf';
}

function uploadsAvailable(req, res, next) {

  if (process.env.MEDIA_UPLOADS_DISABLED === 'true') {

    return fail(
      res,
      503,
      'Document uploads temporarily unavailable'
    );
  }

  next();
}

async function requireDraft(req, res, next) {

  if (!validId(req.params.id)) {

    return fail(
      res,
      400,
      'Invalid publication ID'
    );
  }

  try {

    const publication =
      await Publication.findById(req.params.id)
        .select('_id status');

    if (!publication) {

      return fail(
        res,
        404,
        'Publication not found'
      );
    }

    if (publication.status !== 'DRAFT') {

      return fail(
        res,
        409,
        'Only draft publications may receive PDF uploads'
      );
    }

    next();

  } catch (error) {

    next(error);
  }
}

function parseUpload(req, res, next) {

  upload(req, res, error => {

    if (!error) {
      return next();
    }

    if (error.code === 'LIMIT_FILE_SIZE') {

      return fail(
        res,
        413,
        'PDF exceeds the 25 MB file limit'
      );
    }

    if (error.code === 'INVALID_PDF_TYPE') {

      return fail(
        res,
        415,
        'Only PDF documents are accepted'
      );
    }

    return fail(
      res,
      400,
      'Invalid document upload'
    );
  });
}

// Authenticated PDF staging.
// No public R2 upload takes place here.

router.post(

  '/admin/publications/:id/document',

  protect,

  editor,

  uploadsAvailable,

  requireDraft,

  parseUpload,

  async (req, res, next) => {

    let staged = null;
    let committed = false;
    let writeAttempted = false;

    try {

      if (!req.file) {

        return fail(
          res,
          400,
          'PDF file required'
        );
      }

      let metadata;

      try {

        metadata = await storage.validatePdf(
          req.file.buffer
        );

      } catch {

        return fail(
          res,
          415,
          'Invalid or unsupported PDF document'
        );
      }

      const current =
        await Publication.findOne({
          _id: req.params.id,
          status: 'DRAFT'
        }).select(
          '+stagingName +document.objectKey'
        );

      if (!current) {

        return fail(
          res,
          409,
          'Publication is no longer a draft'
        );
      }

      if (current.document?.objectKey) {

        return fail(
          res,
          409,
          'Previously published document requires the unpublish workflow'
        );
      }

      staged = await storage.stagePdf(
        req.file.buffer
      );

      const previousName =
        current.stagingName || null;

      const filter = {
        _id: current._id,
        status: 'DRAFT',

        $or: [
          { stagingName: previousName },
          ...(previousName === null
            ? [{ stagingName: { $exists: false } }]
            : [])
        ],

        'document.objectKey': null
      };

      writeAttempted = true;

      const updated =
        await Publication.findOneAndUpdate(

          filter,

          {
            $set: {

              stagingName:
                staged.stagingName,

              document: {

                originalName:
                  safeFilename(req.file.originalname),

                mimeType:
                  metadata.mimeType,

                size:
                  metadata.size
              },

              updatedBy:
                req.user._id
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
          res,
          409,
          'Publication changed during upload. Please retry.'
        );
      }

      committed = true;

      if (previousName) {

        try {

          await storage.removeDraft(
            previousName
          );

        } catch {

          // Retain the successful new document.
          // Unreferenced draft cleanup is handled separately.

          console.warn(
            '[PUBLICATIONS] Previous draft cleanup required'
          );
        }
      }

      return res.status(200).json({

        success: true,

        message:
          'PDF securely staged as a draft',

        data: updated.toJSON()
      });

    } catch (error) {

      next(error);

    } finally {

      if (
        staged &&
        !committed &&
        !writeAttempted
      ) {

        try {

          await storage.removeDraft(
            staged.stagingName
          );

        } catch {

          console.warn(
            '[PUBLICATIONS] Draft cleanup required'
          );
        }
      }

      if (req.file?.buffer) {
        req.file.buffer = null;
      }
    }
  }
);

module.exports = router;

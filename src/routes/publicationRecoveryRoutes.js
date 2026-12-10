
'use strict';

// NOMADS_PUBLICATIONS_RECOVERY_INSPECTION_V1

const express = require('express');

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

const interruptedStates = [
  'PUBLISHING',
  'UNPUBLISHING'
];

function validId(value) {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{24}$/i.test(value)
  );
}

function recommendation({
  status,
  privateCopyValid,
  objectExists
}) {

  if (!privateCopyValid) {
    return 'PRIVATE_DOCUMENT_REVIEW_REQUIRED';
  }

  if (objectExists === null) {
    return 'R2_CONNECTION_REVIEW_REQUIRED';
  }

  if (status === 'PUBLISHING') {

    return objectExists
      ? 'VERIFY_OBJECT_BEFORE_FINALIZATION'
      : 'REVIEW_BEFORE_RETURNING_TO_DRAFT';
  }

  if (status === 'UNPUBLISHING') {

    return objectExists
      ? 'PUBLIC_OBJECT_REMOVAL_REQUIRED'
      : 'VERIFY_CDN_BEFORE_DRAFT_FINALIZATION';
  }

  return 'NO_INTERRUPTED_OPERATION';
}

router.get(

  '/admin/publication-recovery',

  protect,

  admin,

  async (req, res, next) => {

    try {

      const records = await Publication.find({

        status: {
          $in: interruptedStates
        }

      })
        .select('title slug status updatedAt')
        .sort({ updatedAt: 1 })
        .limit(100);

      res.set('Cache-Control', 'no-store');

      res.json({

        success: true,

        data: records,

        message:
          'Read-only interrupted publication inspection'

      });

    } catch (error) {

      next(error);
    }
  }
);

router.get(

  '/admin/publication-recovery/:id',

  protect,

  admin,

  async (req, res, next) => {

    try {

      if (!validId(req.params.id)) {

        return res.status(400).json({
          success: false,
          message: 'Invalid publication ID'
        });
      }

      const record = await Publication.findById(
        req.params.id
      ).select(
        '+stagingName +document.objectKey'
      );

      if (!record) {

        return res.status(404).json({
          success: false,
          message: 'Publication not found'
        });
      }

      if (!interruptedStates.includes(
        record.status
      )) {

        return res.status(409).json({
          success: false,
          message: 'Publication has no interrupted operation'
        });
      }

      let privateCopyValid = false;
      let publicObjectExists = null;

      if (record.stagingName) {

        try {

          const buffer = await storage.readDraft(
            record.stagingName
          );

          privateCopyValid =
            buffer.length === record.document?.size;

        } catch {

          privateCopyValid = false;
        }
      }

      const key = record.document?.objectKey;

      if (

        typeof key === 'string' &&

        key.startsWith(
          'publications/documents/'
        )

      ) {

        try {

          storage.validateObjectKey(key);

          publicObjectExists =
            await storage.objectExists(key);

        } catch {

          publicObjectExists = null;
        }
      }

      res.set('Cache-Control', 'no-store');

      res.json({

        success: true,

        data: {

          id: record._id,

          title: record.title,

          status: record.status,

          updatedAt: record.updatedAt,

          privateCopyValid,

          publicObjectExists,

          recommendation: recommendation({

            status: record.status,

            privateCopyValid,

            objectExists: publicObjectExists

          }),

          readOnly: true

        }
      });

    } catch (error) {

      next(error);
    }
  }
);

module.exports = router;

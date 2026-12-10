
'use strict';

// NOMADS_PUBLICATIONS_PUBLISHING_V1

const Publication = require('../models/Publication');
const Media = require('../models/Media');

const storage = require(
  '../services/publicationStorage'
);

function validId(value) {

  return (
    typeof value === 'string' &&
    /^[a-f0-9]{24}$/i.test(value)
  );
}

function fail(res, status, message) {

  return res.status(status).json({
    success: false,
    message
  });
}

function isPublisher(role) {

  return [
    'SUPER_ADMIN',
    'ADMIN'
  ].includes(role);
}

function validDocument(record) {

  return Boolean(
    record.stagingName &&
    record.document?.originalName &&
    record.document?.mimeType === 'application/pdf' &&
    Number.isInteger(record.document?.size) &&
    record.document.size > 0 &&
    record.document.size <= storage.MAX_PDF_SIZE
  );
}

function transitionFilter(record, status) {

  return {
    _id: record._id,
    status,
    updatedAt: record.updatedAt
  };
}

async function publish(req, res, next) {

  let operationStarted = false;

  try {

    if (!isPublisher(req.user?.role)) {

      return fail(
        res, 403,
        'Publication approval required'
      );
    }

    if (!validId(req.params.id)) {

      return fail(
        res, 400,
        'Invalid publication ID'
      );
    }

    if (!storage.isEnabled()) {

      return fail(
        res, 503,
        'Publication storage unavailable'
      );
    }

    const current = await Publication.findById(
      req.params.id
    ).select(
      '+stagingName +document.objectKey'
    );

    if (!current) {

      return fail(
        res, 404,
        'Publication not found'
      );
    }

    if (current.status !== 'DRAFT') {

      return fail(
        res, 409,
        'Only draft publications may be published'
      );
    }

    if (!validDocument(current)) {

      return fail(
        res, 400,
        'A valid staged PDF is required'
      );
    }

    if (current.document.objectKey) {

      return fail(
        res, 409,
        'Existing object requires recovery'
      );
    }

    if (current.coverImage) {

      const cover = await Media.exists({
        _id: current.coverImage,
        mediaType: 'IMAGE',
        visibility: 'PUBLIC',
        archived: false,
        deletionState: {
          $nin: [
            'DELETION_PENDING',
            'DELETED'
          ]
        }
      });

      if (!cover) {

        return fail(
          res, 400,
          'Publication cover image unavailable'
        );
      }
    }

    const buffer = await storage.readDraft(
      current.stagingName
    );

    if (buffer.length !== current.document.size) {

      return fail(
        res, 409,
        'Staged PDF metadata mismatch'
      );
    }

    const key = storage.createDocumentKey();

    // Validate the full proposed published record
    // before changing database state.

    const candidate = new Publication(
      current.toObject()
    );

    candidate.stagingName =
      current.stagingName;

    candidate.document.objectKey = key;
    candidate.status = 'PUBLISHED';

    await candidate.validate();

    // Claim the operation atomically.
    // Other draft operations become unavailable.

    const claimed =
      await Publication.findOneAndUpdate(

        {
          ...transitionFilter(
            current, 'DRAFT'
          ),
          stagingName: current.stagingName,
          'document.objectKey': null
        },

        {
          $set: {
            status: 'PUBLISHING',
            'document.objectKey': key,
            updatedBy: req.user._id
          }
        },

        {
          returnDocument: 'after',
          runValidators: true
        }
      );

    if (!claimed) {

      return fail(
        res, 409,
        'Publication changed. Refresh and retry.'
      );
    }

    operationStarted = true;

    // The object key is recorded before R2 upload,
    // allowing recovery if the process stops.

    await storage.uploadPublishedPdf({
      key,
      buffer,
      visibility: 'PUBLIC'
    });

    const exists = await storage.objectExists(
      key
    );

    if (!exists) {

      throw new Error(
        'Published PDF verification failed'
      );
    }

    const published =
      await Publication.findOneAndUpdate(

        {
          _id: current._id,
          status: 'PUBLISHING',
          'document.objectKey': key
        },

        {
          $set: {
            status: 'PUBLISHED',
            updatedBy: req.user._id
          }
        },

        {
          returnDocument: 'after',
          runValidators: true
        }
      );

    if (!published) {

      throw new Error(
        'Publication finalization failed'
      );
    }

    // Keep the private staged PDF.
    // It is needed when unpublishing.

    return res.json({

      success: true,

      message:
        'Publication successfully published',

      data: published.toJSON()
    });

  } catch (error) {

    if (operationStarted) {

      // Do not blindly delete or revert an object
      // after an ambiguous database or network result.

      console.error(
        '[PUBLICATIONS] Publishing recovery required'
      );

      return fail(
        res, 503,
        'Publishing interrupted. Administrator recovery required.'
      );
    }

    next(error);
  }
}

async function unpublish(req, res, next) {

  let operationStarted = false;

  try {

    if (!isPublisher(req.user?.role)) {

      return fail(
        res, 403,
        'Publication approval required'
      );
    }

    if (!validId(req.params.id)) {

      return fail(
        res, 400,
        'Invalid publication ID'
      );
    }

    const current = await Publication.findById(
      req.params.id
    ).select(
      '+stagingName +document.objectKey'
    );

    if (!current) {

      return fail(
        res, 404,
        'Publication not found'
      );
    }

    if (current.status !== 'PUBLISHED') {

      return fail(
        res, 409,
        'Only published records may be unpublished'
      );
    }

    if (!validDocument(current)) {

      return fail(
        res, 409,
        'Private document recovery required'
      );
    }

    const key =
      current.document?.objectKey;

    storage.validateObjectKey(key);

    if (!key.startsWith(
      'publications/documents/'
    )) {

      return fail(
        res, 409,
        'Invalid publication document reference'
      );
    }

    // Confirm the private copy exists before
    // removing the public document.

    const buffer = await storage.readDraft(
      current.stagingName
    );

    if (buffer.length !== current.document.size) {

      return fail(
        res, 409,
        'Private document verification failed'
      );
    }

    const claimed =
      await Publication.findOneAndUpdate(

        {
          ...transitionFilter(
            current, 'PUBLISHED'
          ),
          'document.objectKey': key
        },

        {
          $set: {
            status: 'UNPUBLISHING',
            updatedBy: req.user._id
          }
        },

        {
          returnDocument: 'after',
          runValidators: true
        }
      );

    if (!claimed) {

      return fail(
        res, 409,
        'Publication changed. Refresh and retry.'
      );
    }

    operationStarted = true;

    await storage.deleteObject(key);

    if (await storage.objectExists(key)) {

      throw new Error(
        'Public PDF still exists'
      );
    }

    const draft =
      await Publication.findOneAndUpdate(

        {
          _id: current._id,
          status: 'UNPUBLISHING',
          'document.objectKey': key
        },

        {
          $set: {
            status: 'DRAFT',
            updatedBy: req.user._id
          },

          $unset: {
            'document.objectKey': 1
          }
        },

        {
          returnDocument: 'after',
          runValidators: true
        }
      );

    if (!draft) {

      throw new Error(
        'Unpublish finalization failed'
      );
    }

    return res.json({

      success: true,

      message:
        'Publication returned to draft. CDN cache removal must be verified.',

      data: draft.toJSON()
    });

  } catch (error) {

    if (operationStarted) {

      console.error(
        '[PUBLICATIONS] Unpublish recovery required'
      );

      return fail(
        res, 503,
        'Unpublish interrupted. Administrator recovery required.'
      );
    }

    next(error);
  }
}

module.exports = {
  publish,
  unpublish,
  validDocument,
  isPublisher,
  transitionFilter
};

'use strict';

/*
 * NOMADS_R2_MEDIA_LIFECYCLE_V1
 *
 * Internal lifecycle implementation.
 * Not exposed for live deletion until concurrent
 * content writes are safely coordinated.
 */

function lifecycleError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function createLifecycle({ Media, storage, getUsage }) {

  async function load(id) {

    return Media.findById(id).select(
      '+objectKey +thumbnailObjectKey'
    );
  }

  function validateRecord(record) {

    if (!record) {
      throw lifecycleError(
        'NOT_FOUND', 'Media not found'
      );
    }

    if (
      record.storageProvider !== 'R2' ||
      record.mediaType !== 'IMAGE' ||
      !storage.categories.includes(record.category)
    ) {

      throw lifecycleError(
        'INVALID_MEDIA',
        'Unsupported R2 media record'
      );
    }

    storage.validateObjectKey(record.objectKey);
    storage.validateObjectKey(
      record.thumbnailObjectKey
    );

    if (
      !record.objectKey.startsWith(
        record.category + '/'
      ) ||
      record.objectKey.includes('/thumbnails/') ||
      !record.thumbnailObjectKey.startsWith(
        record.category + '/thumbnails/'
      ) ||
      record.objectKey === record.thumbnailObjectKey
    ) {

      throw lifecycleError(
        'INVALID_KEYS',
        'Invalid media storage keys'
      );
    }
  }

  async function removeUnusedImage(id, actor) {

    if (
      !actor ||
      !['SUPER_ADMIN', 'ADMIN'].includes(actor.role)
    ) {

      throw lifecycleError(
        'FORBIDDEN', 'Access denied'
      );
    }

    if (!/^[a-f0-9]{24}$/i.test(String(id))) {

      throw lifecycleError(
        'INVALID_ID', 'Invalid media ID'
      );
    }

    let record = await load(id);

    validateRecord(record);

    if (
      record.deletionState === 'DELETED' &&
      record.archived
    ) {

      return {
        success: true,
        alreadyDeleted: true
      };
    }

    if (record.archived) {

      throw lifecycleError(
        'INVALID_STATE',
        'Media is already archived'
      );
    }

    const initialUsage = await getUsage(id);

    if (initialUsage.length) {

      throw lifecycleError(
        'MEDIA_IN_USE',
        'Media linked to website content'
      );
    }

    const pending = await Media.findOneAndUpdate({
      _id: id,
      storageProvider: 'R2',
      archived: false,
      visibility: 'PUBLIC',
      $or: [
        { deletionState: 'ACTIVE' },
        { deletionState: 'DELETION_PENDING' },
        { deletionState: { $exists: false } }
      ]
    }, {
      $set: {
        deletionState: 'DELETION_PENDING'
      }
    }, {
      returnDocument: 'after',
      runValidators: true
    }).select(
      '+objectKey +thumbnailObjectKey'
    );

    if (!pending) {

      throw lifecycleError(
        'STATE_CONFLICT',
        'Media state changed'
      );
    }

    validateRecord(pending);

    record = pending;

    // Recheck references after reserving the record.
    // This does not replace transactional coordination
    // with content writers.
    const latestUsage = await getUsage(id);

    if (latestUsage.length) {

      throw lifecycleError(
        'MEDIA_IN_USE',
        'Media references changed during deletion'
      );
    }

    for (const key of [
      record.objectKey,
      record.thumbnailObjectKey
    ]) {

      if (await storage.objectExists(key)) {
        await storage.deleteObject(key);
      }

      if (await storage.objectExists(key)) {

        throw lifecycleError(
          'DELETE_NOT_VERIFIED',
          'Cloud object deletion not verified'
        );
      }
    }

    const archived = await Media.findOneAndUpdate({
      _id: id,
      storageProvider: 'R2',
      archived: false,
      deletionState: 'DELETION_PENDING'
    }, {
      $set: {
        deletionState: 'DELETED',
        archived: true,
        visibility: 'PRIVATE',
        deletedAt: new Date(),
        publicUrl: null,
        thumbnailUrl: null
      }
    }, {
      returnDocument: 'after',
      runValidators: true
    });

    if (!archived) {

      const current = await load(id);

      if (
        current?.archived &&
        current.deletionState === 'DELETED'
      ) {

        return {
          success: true,
          alreadyDeleted: true
        };
      }

      throw lifecycleError(
        'FINALIZATION_FAILED',
        'Deletion finalization requires retry'
      );
    }

    return {
      success: true,
      alreadyDeleted: false
    };
  }

  return {
    removeUnusedImage
  };
}

module.exports = {
  createLifecycle
};

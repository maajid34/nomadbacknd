const express = require('express');
const multer = require('multer');
let sharp = null;

try {
  sharp = require('sharp');
} catch {
  console.warn('[WARN] Sharp unavailable on this runtime');
}

// Avoid retaining image file handles during processing.
if (sharp) sharp.cache(false);
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs/promises');

const Media = require('../models/Media');
const storage = require('../services/mediaStorage');
const r2Storage = require('../services/r2Storage');

/*
 * NOMADS_R2_UPLOAD_API_V1
 * Disabled by default until integration testing.
 */

function useR2Storage(category, mediaType, visibility) {
  return (
    process.env.R2_MEDIA_ENABLED === 'true' &&
    r2Storage.categories.includes(category) &&
    mediaType === 'IMAGE' &&
    visibility === 'PUBLIC'
  );
}
const { getUsage } = require('../services/mediaUsage');
const { protect, authorize } = require('../middleware/auth');

const router = express.Router();
const editor = authorize('SUPER_ADMIN', 'ADMIN', 'EDITOR');
const admin = authorize('SUPER_ADMIN', 'ADMIN');

const formats = {
  'image/jpeg': ['IMAGE', 'jpg'],
  'image/png': ['IMAGE', 'png'],
  'image/webp': ['IMAGE', 'webp'],
  'application/pdf': ['DOCUMENT', 'pdf'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    ['DOCUMENT', 'docx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
    ['DOCUMENT', 'xlsx'],
  'video/mp4': ['VIDEO', 'mp4'],
  'video/webm': ['VIDEO', 'webm']
};

function limit(key, fallback) {
  const value = Number(process.env[key] || fallback);

  return Number.isFinite(value) && value > 0
    ? Math.min(value, 100) : fallback;
}

const limits = {
  IMAGE: limit('MAX_IMAGE_SIZE_MB', 10),
  DOCUMENT: limit('MAX_DOCUMENT_SIZE_MB', 25),
  VIDEO: limit('MAX_VIDEO_SIZE_MB', 100)
};

const upload = multer({
  dest: path.join(storage.root, 'temporary'),
  limits: {
    files: 1,
    fields: 8,
    fieldSize: 4096,
    parts: 10,
    fileSize: Math.max(...Object.values(limits)) * 1048576
  }
}).single('file');

function fail(res, code, message) {
  return res.status(code).json({
    success: false, message
  });
}

function validId(id) {
  return /^[a-f0-9]{24}$/i.test(id || '');
}

function pagination(req) {
  return {
    page: Math.min(10000,
      Math.max(1, parseInt(req.query.page, 10) || 1)),
    limit: Math.min(100,
      Math.max(1, parseInt(req.query.limit, 10) || 24))
  };
}

router.post(
  '/admin/media/upload',
  protect,
  editor,
  (req, res, next) => {
    if (!sharp || process.env.MEDIA_UPLOADS_DISABLED === 'true') {
      return res.status(503).json({
        success: false,
        message: 'Media uploads temporarily unavailable'
      });
    }
    next();
  },
  (req, res, next) => {
    upload(req, res, error => {
      if (error) {
        return fail(
          res,
          error.code === 'LIMIT_FILE_SIZE' ? 413 : 400,
          'Invalid upload'
        );
      }

      next();
    });
  },
  async (req, res, next) => {
    const file = req.file;
    const generated = [];
    const generatedR2 = [];
    let saved = false;
    let databaseWriteAttempted = false;
    let pendingMediaId = null;

    try {
      if (!file) return fail(res, 400, 'File required');

      const category = req.body.category || 'general';
      const visibility = req.body.visibility || 'PRIVATE';

      if (
        !storage.categories.includes(category) ||
        !['PRIVATE', 'PUBLIC'].includes(visibility)
      ) {
        return fail(res, 400, 'Invalid media configuration');
      }

      if (
        visibility === 'PUBLIC' &&
        !['SUPER_ADMIN', 'ADMIN'].includes(req.user.role)
      ) {
        return fail(res, 403, 'Approval required');
      }

      const { fileTypeFromFile } = await import('file-type');

      let detected;

      try {
        detected = await fileTypeFromFile(file.path);
      } catch {
        return fail(res, 415, 'Invalid file');
      }

      const format = detected && formats[detected.mime];

      if (!format) {
        return fail(res, 415, 'Unsupported file format');
      }

      const [mediaType, extension] = format;

      if (file.size > limits[mediaType] * 1048576) {
        return fail(res, 413, 'File too large');
      }

      const id = crypto.randomUUID();
      const filename = id + '.' +
        (mediaType === 'IMAGE' ? 'webp' : extension);

      const relativePath = category + '/' + filename;
      const destination = storage.resolveFile(relativePath);

      generated.push(relativePath);

      let thumbnailPath = null;

      if (mediaType === 'IMAGE') {
        try {
          await sharp(file.path, {
            limitInputPixels: 40000000
          }).rotate().resize({
            width: 1920,
            height: 1920,
            fit: 'inside',
            withoutEnlargement: true
          }).webp({
            quality: 85
          }).toFile(destination);

          thumbnailPath = 'thumbnails/' + id + '.webp';

          generated.push(thumbnailPath);

          await sharp(destination).resize({
            width: 400,
            height: 300,
            fit: 'inside',
            withoutEnlargement: true
          }).webp({
            quality: 75
          }).toFile(storage.resolveFile(thumbnailPath));
        } catch {
          return fail(res, 415, 'Image processing failed');
        }
      } else {
        await fs.copyFile(file.path, destination);
      }

      const stat = await fs.stat(destination);

      const r2Enabled = useR2Storage(
        category,
        mediaType,
        visibility
      );

      let r2Metadata = null;

      if (r2Enabled) {

        if (!r2Storage.isConfigured()) {
          return fail(
            res,
            503,
            'Cloud image storage unavailable'
          );
        }

        const objectKey =
          r2Storage.createObjectKey(category);

        const thumbnailObjectKey =
          r2Storage.createObjectKey(category, true);

        async function uploadTracked(key, buffer) {

          generatedR2.push(key);

          try {

            return await r2Storage.uploadImage({
              key,
              buffer,
              visibility: 'PUBLIC'
            });

          } catch (error) {

            if (
              error.$metadata?.httpStatusCode === 412
            ) {

              const index = generatedR2.indexOf(key);

              if (index !== -1) {
                generatedR2.splice(index, 1);
              }
            }

            throw error;
          }
        }

        const imageResult = await uploadTracked(
          objectKey,
          await fs.readFile(destination)
        );

        const thumbnailResult = await uploadTracked(
          thumbnailObjectKey,
          await fs.readFile(
            storage.resolveFile(thumbnailPath)
          )
        );

        r2Metadata = {
          storageProvider: 'R2',
          objectKey,
          thumbnailObjectKey,
          publicUrl: imageResult.url,
          thumbnailUrl: thumbnailResult.url,
          etag: imageResult.etag,
          relativePath: null,
          thumbnailPath: null
        };
      }

      const originalName = path.basename(
        file.originalname.replace(/\\/g, '/')
      ).slice(0, 255);

      pendingMediaId = new Media()._id;

      databaseWriteAttempted = true;

      const data = await Media.create({
        _id: pendingMediaId,
        title: String(req.body.title || originalName).slice(0, 250),
        originalName,
        filename,
        relativePath,
        thumbnailPath,
        mediaType,
        category,
        size: stat.size,
        mimeType: mediaType === 'IMAGE'
          ? 'image/webp' : detected.mime,
        visibility,
        altText: String(req.body.altText || '').slice(0, 500),
        caption: String(req.body.caption || '').slice(0, 1000),
        uploadedBy: req.user._id,
        ...(r2Metadata || {
          storageProvider: 'LOCAL'
        })
      });

      saved = true;

      res.status(201).json({
        success: true, data
      });
    } catch (error) {
      next(error);
    } finally {
      if (file) {
        await nomadsRemoveTemporaryFile(file.path)
          .catch(() => console.error('[WARN] Temporary file cleanup'));
      }

      let cleanupAllowed = !saved;

      if (
        !saved &&
        databaseWriteAttempted &&
        pendingMediaId
      ) {

        try {

          const existing = await Media.exists({
            _id: pendingMediaId
          });

          cleanupAllowed = !existing;

        } catch {

          cleanupAllowed = false;

          console.error(
            '[WARN] Media database write uncertain; cleanup deferred'
          );
        }
      }

      if (
        generatedR2.length &&
        cleanupAllowed
      ) {

        for (const key of generatedR2) {

          await r2Storage.deleteObject(key)
            .catch(() => console.error(
              '[WARN] R2 cleanup required: ' + key
            ));
        }
      }

      if (cleanupAllowed || (saved && generatedR2.length)) {

        for (const relative of generated) {

          await storage.removeFile(relative)
            .catch(() => console.error(
              '[WARN] Local media cleanup'
            ));
        }
      }
    }
  }
);

router.get('/admin/media', protect, async (req, res) => {
  const { page, limit } = pagination(req);
  const filter = {
    archived: false,
    deletionState: {
      $nin: ['DELETION_PENDING', 'DELETED']
    }
  };

  if (['IMAGE', 'DOCUMENT', 'VIDEO'].includes(req.query.type)) {
    filter.mediaType = req.query.type;
  }

  if (storage.categories.includes(req.query.category)) {
    filter.category = req.query.category;
  }

  if (typeof req.query.search === 'string') {
    filter.title = {
      $regex: req.query.search.slice(0, 100)
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      $options: 'i'
    };
  }

  const [data, total] = await Promise.all([
    Media.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Media.countDocuments(filter)
  ]);

  res.json({
    success: true,
    data,
    pagination: {
      page, limit, total,
      pages: Math.ceil(total / limit)
    }
  });
});

router.patch('/admin/media/:id', protect, editor, async (req, res) => {
  if (!validId(req.params.id)) {
    return fail(res, 400, 'Invalid ID');
  }

  const body = req.body || {};
  const allowed = ['title', 'altText', 'caption', 'visibility'];

  if (Object.keys(body).some(key =>
    !allowed.includes(key) || typeof body[key] !== 'string'
  )) {
    return fail(res, 400, 'Invalid media fields');
  }

  if ('visibility' in body) {
    if (!['SUPER_ADMIN', 'ADMIN'].includes(req.user.role)) {
      return fail(res, 403, 'Access denied');
    }

    if (!['PRIVATE', 'PUBLIC'].includes(body.visibility)) {
      return fail(res, 400, 'Invalid visibility');
    }

    if (body.visibility === 'PRIVATE') {

      const current = await Media.findById(
        req.params.id
      ).select('storageProvider');

      if (
        current &&
        current.storageProvider === 'R2'
      ) {
        return fail(
          res,
          409,
          'R2 visibility changes are temporarily restricted'
        );
      }

      const usage = await getUsage(req.params.id);

      if (usage.some(item => item.status === 'PUBLISHED')) {
        return fail(res, 409, 'Media linked to published content');
      }
    }
  }

  try {
    const data = await Media.findOneAndUpdate({
      _id: req.params.id,
      archived: false,
      deletionState: {
        $nin: ['DELETION_PENDING', 'DELETED']
      },
      ...(body.visibility === 'PRIVATE'
        ? { storageProvider: { $ne: 'R2' } }
        : {})
    }, {
      $set: body
    }, {
      returnDocument: 'after',
      runValidators: true
    });

    if (!data) return fail(res, 404, 'Media not found');

    res.json({ success: true, data });
  } catch (error) {
    if (['ValidationError', 'CastError'].includes(error.name)) {
      return fail(res, 400, 'Invalid media data');
    }

    throw error;
  }
});

router.get('/admin/media/:id/usage', protect, async (req, res) => {
  if (!validId(req.params.id)) {
    return fail(res, 400, 'Invalid ID');
  }

  if (!(await Media.exists({ _id: req.params.id }))) {
    return fail(res, 404, 'Media not found');
  }

  const data = await getUsage(req.params.id);

  res.json({
    success: true,
    data,
    count: data.length
  });
});

router.delete('/admin/media/:id', protect, admin, async (req, res) => {
  if (!validId(req.params.id)) {
    return fail(res, 400, 'Invalid ID');
  }

  const current = await Media.findById(
    req.params.id
  ).select('storageProvider');

  if (
    current &&
    current.storageProvider === 'R2'
  ) {

    return fail(
      res,
      409,
      'R2 deletion is temporarily restricted'
    );
  }

  if ((await getUsage(req.params.id)).length) {
    return fail(res, 409, 'Media linked to website content');
  }

  const data = await Media.findOneAndUpdate({
    _id: req.params.id,
    archived: false,
    storageProvider: { $ne: 'R2' }
  }, {
    $set: {
      archived: true,
      visibility: 'PRIVATE'
    }
  }, {
    returnDocument: 'after'
  });

  if (!data) return fail(res, 404, 'Media not found');

  res.json({
    success: true,
    message: 'Media archived'
  });
});

function serve(publicAccess, thumbnail = false) {
  return async (req, res) => {
    if (!validId(req.params.id)) {
      return fail(res, 400, 'Invalid ID');
    }

    const filter = {
      _id: req.params.id,
      archived: false,
      deletionState: {
        $nin: ['DELETION_PENDING', 'DELETED']
      }
    };

    if (publicAccess) filter.visibility = 'PUBLIC';

    const record = await Media.findOne(filter)
      .select(
        '+relativePath +thumbnailPath ' +
        '+objectKey +thumbnailObjectKey'
      );

    if (!record) return fail(res, 404, 'Media not found');

    if (record.storageProvider === 'R2') {

      if (
        record.visibility !== 'PUBLIC' ||
        record.archived ||
        record.mediaType !== 'IMAGE' ||
        !r2Storage.categories.includes(record.category)
      ) {

        return fail(res, 404, 'File not found');
      }

      const key = thumbnail
        ? record.thumbnailObjectKey
        : record.objectKey;

      if (!key) {
        return fail(res, 404, 'File not found');
      }

      let url;

      try {

        r2Storage.validateObjectKey(key);

        const expectedPrefix = thumbnail
          ? record.category + '/thumbnails/'
          : record.category + '/';

        if (
          !key.startsWith(expectedPrefix) ||
          (!thumbnail && key.includes('/thumbnails/'))
        ) {
          return fail(res, 404, 'File not found');
        }

        url = r2Storage.getPublicUrl(key);

      } catch {

        return fail(res, 503, 'Image storage unavailable');
      }

      res.set('Cache-Control', 'private, no-store');

      res.set(
        'Cross-Origin-Resource-Policy',
        publicAccess ? 'cross-origin' : 'same-origin'
      );

      res.set('X-Content-Type-Options', 'nosniff');

      /*
       * NOMADS_R2_IMAGE_DELIVERY_V1
       * Public images may redirect to R2.
       * Admin previews remain on the authenticated API.
       */

      if (publicAccess) {
        return res.redirect(302, url);
      }

      try {

        const object = await r2Storage.getObject(key);

        if (
          object.ContentType !== 'image/webp' ||
          !object.Body ||
          !Number.isFinite(object.ContentLength) ||
          object.ContentLength <= 0 ||
          object.ContentLength > 10 * 1024 * 1024
        ) {

          object.Body?.destroy?.();

          return fail(
            res, 415, 'Invalid stored image'
          );
        }

        const bytes = Buffer.from(
          await object.Body.transformToByteArray()
        );

        if (
          bytes.length !== object.ContentLength ||
          bytes.length < 12 ||
          bytes.toString('ascii', 0, 4) !== 'RIFF' ||
          bytes.toString('ascii', 8, 12) !== 'WEBP'
        ) {

          return fail(
            res, 415, 'Invalid stored image'
          );
        }

        res.type('image/webp');
        return res.send(bytes);

      } catch (error) {

        if (
          error.$metadata?.httpStatusCode === 404 ||
          error.name === 'NoSuchKey' ||
          error.name === 'NotFound'
        ) {

          return fail(
            res, 404, 'File not found'
          );
        }

        return fail(
          res, 503, 'Image storage unavailable'
        );
      }
    }

    const relative = thumbnail
      ? record.thumbnailPath
      : record.relativePath;

    if (!relative) return fail(res, 404, 'File not found');

    const absolute = storage.resolveFile(relative);

    try {
      await fs.access(absolute);
    } catch {
      return fail(res, 404, 'File not found');
    }

    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set(
      'Cross-Origin-Resource-Policy',
      publicAccess ? 'cross-origin' : 'same-origin'
    );

    res.type(thumbnail ? 'image/webp' : record.mimeType);

    if (record.mediaType === 'DOCUMENT') {
      return res.download(absolute, record.originalName);
    }

    res.sendFile(absolute);
  };
}

router.get('/admin/media/:id/file', protect, serve(false));
router.get('/admin/media/:id/thumbnail', protect, serve(false, true));
router.get('/public/media/:id/file', serve(true));
router.get('/public/media/:id/thumbnail', serve(true, true));

module.exports = router;

async function nomadsRemoveTemporaryFile(filePath) {
  const retryable = new Set([
    'EBUSY',
    'EPERM',
    'EACCES'
  ]);

  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await fs.rm(filePath, { force: true });
      return;
    } catch (error) {
      if (
        !retryable.has(error.code) ||
        attempt === 5
      ) {
        throw error;
      }

      await new Promise(resolve =>
        setTimeout(resolve, 300 * (attempt + 1))
      );
    }
  }
}

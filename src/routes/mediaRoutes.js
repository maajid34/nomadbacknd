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
    let saved = false;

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

      const originalName = path.basename(
        file.originalname.replace(/\\/g, '/')
      ).slice(0, 255);

      const data = await Media.create({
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
        uploadedBy: req.user._id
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

      if (!saved) {
        for (const relative of generated) {
          await storage.removeFile(relative)
            .catch(() => console.error('[WARN] Media cleanup'));
        }
      }
    }
  }
);

router.get('/admin/media', protect, async (req, res) => {
  const { page, limit } = pagination(req);
  const filter = { archived: false };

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
      const usage = await getUsage(req.params.id);

      if (usage.some(item => item.status === 'PUBLISHED')) {
        return fail(res, 409, 'Media linked to published content');
      }
    }
  }

  try {
    const data = await Media.findOneAndUpdate({
      _id: req.params.id, archived: false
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

  if ((await getUsage(req.params.id)).length) {
    return fail(res, 409, 'Media linked to website content');
  }

  const data = await Media.findOneAndUpdate({
    _id: req.params.id, archived: false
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
      archived: false
    };

    if (publicAccess) filter.visibility = 'PUBLIC';

    const record = await Media.findOne(filter)
      .select('+relativePath +thumbnailPath');

    if (!record) return fail(res, 404, 'Media not found');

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

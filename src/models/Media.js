const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  title: {
    type: String, required: true,
    trim: true, maxlength: 250
  },
  originalName: {
    type: String, required: true,
    maxlength: 255
  },
  filename: {
    type: String, required: true, unique: true
  },
  storageProvider: {
    type: String,
    enum: ['LOCAL', 'R2'],
    default: 'LOCAL',
    required: true
  },

  deletionState: {
    type: String,
    enum: [
      'ACTIVE',
      'DELETION_PENDING',
      'DELETED'
    ],
    default: 'ACTIVE',
    index: true
  },

  deletedAt: {
    type: Date,
    default: null
  },

  objectKey: {
    type: String,
    default: null,
    maxlength: 180,
    select: false
  },

  thumbnailObjectKey: {
    type: String,
    default: null,
    maxlength: 180,
    select: false
  },

  publicUrl: {
    type: String,
    default: null,
    maxlength: 2048
  },

  thumbnailUrl: {
    type: String,
    default: null,
    maxlength: 2048
  },

  etag: {
    type: String,
    default: null,
    maxlength: 250,
    select: false
  },

  relativePath: {
    type: String,
    required: function () {
      return this.storageProvider !== 'R2';
    },
    select: false
  },
  thumbnailPath: {
    type: String, default: null, select: false
  },
  mimeType: {
    type: String, required: true
  },
  mediaType: {
    type: String,
    enum: ['IMAGE', 'DOCUMENT', 'VIDEO'],
    required: true
  },
  category: {
    type: String,
    enum: [
      'branding', 'hero', 'programs',
      'projects', 'news', 'gallery',
      'documents', 'videos', 'general'
    ],
    default: 'general'
  },
  size: {
    type: Number, required: true, min: 0
  },
  altText: {
    type: String, default: '', maxlength: 500
  },
  caption: {
    type: String, default: '', maxlength: 1000
  },
  visibility: {
    type: String,
    enum: ['PRIVATE', 'PUBLIC'],
    default: 'PRIVATE'
  },
  archived: {
    type: Boolean, default: false
  },
  uploadedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User', required: true
  }
}, {
  timestamps: true,
  strict: 'throw'
});

schema.index({
  archived: 1, category: 1, mediaType: 1
});

schema.virtual('url').get(function () {
  return this.visibility === 'PUBLIC' &&
    !this.archived &&
    this.deletionState !== 'DELETION_PENDING' &&
    this.deletionState !== 'DELETED'
    ? '/api/public/media/' + this._id + '/file'
    : null;
});

schema.virtual('adminUrl').get(function () {
  return this.deletionState === 'DELETION_PENDING' ||
    this.deletionState === 'DELETED'
      ? null
      : '/api/admin/media/' + this._id + '/file';
});

schema.set('toJSON', {
  virtuals: true,
  transform: (_, data) => {
    delete data.relativePath;
    delete data.thumbnailPath;
    delete data.objectKey;
    delete data.thumbnailObjectKey;
    delete data.etag;

    if (
      data.visibility !== 'PUBLIC' ||
      data.archived ||
      data.deletionState === 'DELETION_PENDING' ||
      data.deletionState === 'DELETED' ||
      data.storageProvider !== 'R2'
    ) {
      delete data.publicUrl;
      delete data.thumbnailUrl;
    }
    delete data.__v;
    return data;
  }
});


/*
 * NOMADS_R2_MEDIA_MODEL_V1
 * R2 is restricted to public WebP images
 * in programs, projects and news.
 */

schema.pre('validate', function () {

  if (this.storageProvider !== 'R2') {
    return;
  }

  if (this.deletionState === 'DELETED') {

    if (
      !this.archived ||
      this.visibility !== 'PRIVATE' ||
      !this.deletedAt ||
      this.publicUrl ||
      this.thumbnailUrl
    ) {

      this.invalidate(
        'deletionState',
        'Invalid finalized deletion state'
      );
    }

    return;
  }

  const r2 = require('../services/r2Storage');

  if (this.mediaType !== 'IMAGE') {
    this.invalidate(
      'mediaType',
      'R2 storage supports images only'
    );
  }

  if (this.mimeType !== 'image/webp') {
    this.invalidate(
      'mimeType',
      'R2 images must be optimized WebP'
    );
  }

  if (!r2.categories.includes(this.category)) {
    this.invalidate(
      'category',
      'Unsupported R2 media category'
    );
  }

  if (this.visibility !== 'PUBLIC') {
    this.invalidate(
      'visibility',
      'Public R2 storage requires PUBLIC visibility'
    );
  }

  if (this.archived) {
    this.invalidate(
      'archived',
      'Active R2 media cannot be archived directly'
    );
  }

  if (!this.objectKey) {
    this.invalidate(
      'objectKey',
      'R2 object key is required'
    );
  } else {

    try {

      r2.validateObjectKey(this.objectKey);

      if (
        !this.objectKey.startsWith(
          this.category + '/'
        ) ||
        this.objectKey.includes('/thumbnails/')
      ) {
        throw new Error('Invalid image category');
      }

      if (
        this.publicUrl !==
        r2.getPublicUrl(this.objectKey)
      ) {
        this.invalidate(
          'publicUrl',
          'R2 public URL does not match object key'
        );
      }

    } catch {

      this.invalidate(
        'objectKey',
        'Invalid R2 object key'
      );
    }
  }

  if (!this.thumbnailObjectKey) {
    this.invalidate(
      'thumbnailObjectKey',
      'R2 thumbnail key is required'
    );
  } else {

    try {

      r2.validateObjectKey(
        this.thumbnailObjectKey
      );

      if (
        !this.thumbnailObjectKey.startsWith(
          this.category + '/thumbnails/'
        )
      ) {
        throw new Error('Invalid thumbnail category');
      }

      if (
        this.thumbnailUrl !==
        r2.getPublicUrl(this.thumbnailObjectKey)
      ) {
        this.invalidate(
          'thumbnailUrl',
          'Thumbnail URL does not match object key'
        );
      }

    } catch {

      this.invalidate(
        'thumbnailObjectKey',
        'Invalid R2 thumbnail key'
      );
    }
  }
});

module.exports = mongoose.model('Media', schema);
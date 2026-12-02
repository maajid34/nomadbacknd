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
  relativePath: {
    type: String, required: true, select: false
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
  return this.visibility === 'PUBLIC' && !this.archived
    ? '/api/public/media/' + this._id + '/file'
    : null;
});

schema.virtual('adminUrl').get(function () {
  return '/api/admin/media/' + this._id + '/file';
});

schema.set('toJSON', {
  virtuals: true,
  transform: (_, data) => {
    delete data.relativePath;
    delete data.thumbnailPath;
    delete data.__v;
    return data;
  }
});

module.exports = mongoose.model('Media', schema);
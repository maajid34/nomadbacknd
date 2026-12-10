
'use strict';

const mongoose = require('mongoose');
const categories = require('./publicationCategories');

const { Schema } = mongoose;

const schema = new Schema({

  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 250
  },

  slug: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    maxlength: 180,
    match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/
  },

  category: {
    type: String,
    required: true,
    enum: categories,
    index: true
  },

  description: {
    type: String,
    required: true,
    trim: true,
    maxlength: 2000
  },

  overview: {
    type: String,
    trim: true,
    maxlength: 20000,
    default: ''
  },

  author: {
    type: String,
    trim: true,
    maxlength: 250,
    default: 'Nomads Integration Support Programme'
  },

  publishedDate: {
    type: Date,
    required: true
  },

  language: {
    type: String,
    enum: [
      'English',
      'Somali',
      'Swahili',
      'Arabic',
      'Amharic',
      'French',
      'Other'
    ],
    default: 'English',
    required: true
  },

  coverImage: {
    type: Schema.Types.ObjectId,
    ref: 'Media',
    default: null
  },


  stagingName: {
    type: String,
    maxlength: 40,
    select: false,
    match: /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.pdf$/
  },

  document: {
    objectKey: {
      type: String,
      maxlength: 180,
      select: false,
      match: /^publications\/documents\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.pdf$/
    },

    originalName: {
      type: String,
      maxlength: 255
    },

    mimeType: {
      type: String,
      enum: ['application/pdf']
    },

    size: {
      type: Number,
      min: 1,
      max: 25 * 1024 * 1024
    }
  },

  featured: {
    type: Boolean,
    default: false
  },

  status: {
    type: String,
    enum: [
      'DRAFT',
      'PUBLISHED',
      'ARCHIVED',
      'PUBLISHING',
      'UNPUBLISHING'
    ],
    default: 'DRAFT',
    index: true
  },

  tags: [{
    type: String,
    trim: true,
    maxlength: 100
  }],

  createdBy: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  updatedBy: {
    type: Schema.Types.ObjectId,
    ref: 'User'
  }

}, {
  timestamps: true,
  strict: 'throw'
});

schema.index({
  status: 1,
  category: 1,
  publishedDate: -1
});

schema.index({
  status: 1,
  featured: 1,
  publishedDate: -1
});

schema.pre('validate', function () {

  if (this.status !== 'PUBLISHED') {
    return;
  }

  if (
    !this.document?.objectKey ||
    !this.document?.originalName ||
    this.document?.mimeType !== 'application/pdf' ||
    !this.document?.size
  ) {
    this.invalidate(
      'document',
      'A valid PDF document is required before publishing.'
    );
  }
});

function sanitize(_, data) {
  delete data.coverObjectKey;
  delete data.stagingName;


  if (data.document) {
    delete data.document.objectKey;
  }

  delete data.__v;

  return data;
}

schema.set('toJSON', {
  transform: sanitize
});

schema.set('toObject', {
  transform: sanitize
});



// NOMADS_PUBLICATION_COVER_V1

schema.add({

  coverObjectKey: {

    type: String,

    select: false,

    maxlength: 180,

    match: /^publications\/covers\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.webp$/
  },

  coverUploaded: {

    type: Boolean,

    default: false
  },

  coverSize: {

    type: Number,

    min: 12,

    max: 10 * 1024 * 1024
  }

});

module.exports =
  mongoose.models.Publication ||
  mongoose.model('Publication', schema);

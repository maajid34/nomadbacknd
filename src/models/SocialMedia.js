const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    default: 'main',
    unique: true,
    immutable: true
  },

  facebook: {
    type: String,
    default: '',
    maxlength: 2048
  },

  instagram: {
    type: String,
    default: '',
    maxlength: 2048
  },

  linkedin: {
    type: String,
    default: '',
    maxlength: 2048
  },

  twitter: {
    type: String,
    default: '',
    maxlength: 2048
  },

  youtube: {
    type: String,
    default: '',
    maxlength: 2048
  },

  tiktok: {
    type: String,
    default: '',
    maxlength: 2048
  },

  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  }

}, {
  timestamps: true,
  collection: 'social_media'
});

module.exports =
  mongoose.models.SocialMedia ||
  mongoose.model('SocialMedia', schema);
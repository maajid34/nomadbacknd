const mongoose = require('mongoose');

const { Schema } = mongoose;

function text(maxlength = 500, required = false) {
  return {
    type: String,
    trim: true,
    maxlength,
    required
  };
}

const mediaRef = {
  type: Schema.Types.ObjectId,
  ref: 'Media',
  default: null
};

const gallery = [{
  type: Schema.Types.ObjectId,
  ref: 'Media'
}];

function makeSchema(fields, options = {}) {
  return new Schema({
    ...fields,

    status: {
      type: String,
      enum: ['DRAFT', 'PUBLISHED'],
      default: 'DRAFT',
      index: true
    },

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },

    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    }

  }, {
    timestamps: true,
    strict: 'throw',
    ...options
  });
}

const slug = {
  type: String,
  required: true,
  trim: true,
  lowercase: true,
  unique: true,
  maxlength: 180,
  match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/
};

module.exports = {
  text,
  mediaRef,
  gallery,
  makeSchema,
  slug
};
const mongoose = require('mongoose');

const {
  text,
  slug,
  mediaRef,
  makeSchema
} = require('./contentSchema');

const schema = makeSchema({
  title: text(200, true),
  slug,

  county: text(150),

  country: {
    type: String,
    default: 'Kenya'
  },

  description: text(10000),

  latitude: {
    type: Number,
    min: -90,
    max: 90
  },

  longitude: {
    type: Number,
    min: -180,
    max: 180
  },

  subCounties: [String],
  operationalAreas: [String],

  coverImage: mediaRef,

  order: {
    type: Number,
    min: 0,
    default: 0
  }
});

module.exports = mongoose.model('Location', schema);
const mongoose = require('mongoose');

const {
  text,
  slug,
  mediaRef,
  gallery,
  makeSchema
} = require('./contentSchema');

const schema = makeSchema({
  title: text(200, true),
  slug,

  icon: text(100),
  description: text(1500),
  overview: text(20000),

  keyActivities: [String],

  coverImage: mediaRef,
  gallery,

  featured: {
    type: Boolean,
    default: false
  },

  order: {
    type: Number,
    min: 0,
    default: 0
  },

  seoTitle: text(180),
  seoDescription: text(500)
});

module.exports = mongoose.model('Program', schema);
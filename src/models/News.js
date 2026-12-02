const mongoose = require('mongoose');

const {
  text,
  slug,
  mediaRef,
  gallery,
  makeSchema
} = require('./contentSchema');

const schema = makeSchema({
  title: text(250, true),
  slug,

  category: text(150),
  location: text(300),
  author: text(150),

  description: text(2000),
  body: text(50000),

  publishedDate: Date,

  coverImage: mediaRef,
  gallery,

  documents: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Media'
  }],

  featured: {
    type: Boolean,
    default: false
  },

  tags: [String],

  seoTitle: text(180),
  seoDescription: text(500)
});

module.exports = mongoose.model('News', schema);
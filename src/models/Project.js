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

  program: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Program',
    default: null
  },

  description: text(2000),
  overview: text(20000),

  location: text(300),
  county: text(150),
  donor: text(250),

  partners: [String],

  startDate: Date,
  endDate: Date,

  projectStatus: {
    type: String,
    enum: ['PLANNED', 'ONGOING', 'COMPLETED'],
    default: 'ONGOING'
  },

  beneficiaries: {
    type: Number,
    min: 0
  },

  activities: [String],
  outcomes: [String],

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

  seoTitle: text(180),
  seoDescription: text(500)
});

module.exports = mongoose.model('Project', schema);
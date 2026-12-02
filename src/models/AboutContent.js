const mongoose = require('mongoose');

const {
  text,
  mediaRef,
  makeSchema
} = require('./contentSchema');

const schema = makeSchema({
  key: {
    type: String,
    default: 'main',
    unique: true,
    immutable: true
  },

  organizationName: text(250),
  shortName: text(50),

  foundedYear: {
    type: Number,
    min: 1800,
    max: 2100
  },

  overview: text(20000),
  history: text(20000),

  mission: text(10000),
  vision: text(10000),

  coreValues: [{
    title: text(150),
    description: text(2000)
  }],

  objectives: [String],
  focusAreas: [String],

  coverImage: mediaRef,
  profileDocument: mediaRef,

  seoTitle: text(180),
  seoDescription: text(500)
});

module.exports = mongoose.model('AboutContent', schema);
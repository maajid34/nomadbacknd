const mongoose = require('mongoose');

const {
  text,
  mediaRef,
  gallery,
  makeSchema
} = require('./contentSchema');

const schema = makeSchema({
  key: {
    type: String,
    default: 'main',
    unique: true,
    immutable: true
  },

  heroTitle: text(200),
  heroSubtitle: text(1000),
  heroBadge: text(100),

  heroImage: mediaRef,
  heroImages: gallery,

  primaryButtonText: text(100),
  primaryButtonLink: text(500),

  secondaryButtonText: text(100),
  secondaryButtonLink: text(500),

  introductionTitle: text(200),
  introduction: text(10000),

  mission: text(5000),
  vision: text(5000),

  coreValues: [{
    title: text(150),
    description: text(2000)
  }],

  seoTitle: text(180),
  seoDescription: text(500)
});

module.exports = mongoose.model('HomeContent', schema);
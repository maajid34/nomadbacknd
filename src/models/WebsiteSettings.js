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

  logo: mediaRef,
  favicon: mediaRef,

  email: text(254),
  phone: text(100),
  whatsapp: text(100),
  address: text(500),

  facebook: text(500),
  twitter: text(500),
  linkedin: text(500),
  instagram: text(500),
  youtube: text(500),

  footerText: text(2000),
  copyrightText: text(250),

  seoTitle: text(180),
  seoDescription: text(500),
  seoKeywords: [String]
});

module.exports = mongoose.model('WebsiteSettings', schema);
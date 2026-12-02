const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  fullName: {
    type: String, required: true,
    trim: true, maxlength: 100
  },
  email: {
    type: String, required: true,
    trim: true, lowercase: true,
    maxlength: 254,
    match: /^[^@\s]+@[^@\s]+\.[^@\s]+$/
  },
  topic: {
    type: String, required: true,
    trim: true, maxlength: 150
  },
  message: {
    type: String, required: true,
    trim: true, maxlength: 1000
  },
  status: {
    type: String,
    enum: ['UNREAD', 'READ', 'REPLIED', 'ARCHIVED'],
    default: 'UNREAD'
  },
  adminNote: {
    type: String, default: '', maxlength: 2000
  }
}, {
  timestamps: true,
  strict: 'throw'
});

module.exports = mongoose.model('Message', schema);
const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User', required: true
  },
  action: {
    type: String, required: true
  },
  resource: {
    type: String, required: true, maxlength: 500
  },
  statusCode: Number
}, {
  timestamps: true
});

module.exports = mongoose.model('ActivityLog', schema);
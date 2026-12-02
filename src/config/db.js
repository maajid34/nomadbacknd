const mongoose = require('mongoose');

async function connectDB() {
  const uri = process.env.MONGODB_URI;

  if (!uri || !/^mongodb(\+srv)?:\/\//.test(uri)) {
    throw new Error('Valid MONGODB_URI required in .env');
  }

  await mongoose.connect(uri, {
    dbName: process.env.DB_NAME || 'nomads_db',
    serverSelectionTimeoutMS: 10000
  });

  console.log('[PASS] MongoDB connected');
}

module.exports = connectDB;
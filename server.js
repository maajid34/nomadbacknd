const path = require('node:path');

require('dotenv').config({
  path: path.join(__dirname, '.env'),
  quiet: true
});

const mongoose = require('mongoose');
const connectDB = require('./src/config/db');
const app = require('./src/app');

async function start() {
  if (
    !process.env.JWT_SECRET ||
    process.env.JWT_SECRET.length < 32
  ) {
    throw new Error('JWT configuration invalid');
  }

  await connectDB();

  const port = Number(process.env.PORT || 5200);
  const host = process.env.HOST || '127.0.0.1';

  const server = app.listen(port, host, () => {
    console.log('[PASS] NOMADS API running on port ' + port);
  });

  server.on('error', async () => {
    console.error('[FAIL] Server startup error');
    await mongoose.disconnect();
    process.exit(1);
  });

  function shutdown() {
    server.close(async () => {
      await mongoose.disconnect();
      process.exit(0);
    });
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

start().catch(() => {
  console.error('[FAIL] Startup failed. Check .env and database configuration.');
  process.exit(1);
});
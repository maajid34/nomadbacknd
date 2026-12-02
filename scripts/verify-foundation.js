const path = require('node:path');

require('dotenv').config({
  path: path.join(__dirname, '..', '.env'),
  quiet: true
});

const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { once } = require('node:events');
const connectDB = require('../src/config/db');
const User = require('../src/models/User');
const app = require('../src/app');

let server;

async function verify() {
  const email = (process.env.NOMADS_BOOTSTRAP_EMAIL || '')
    .trim()
    .toLowerCase();

  const password = process.env.NOMADS_BOOTSTRAP_PASSWORD || '';

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new Error('Configure valid admin email in .env');
  }

  if (
    password.length < 12 ||
    Buffer.byteLength(password, 'utf8') > 72
  ) {
    throw new Error('Configure valid admin password in .env');
  }

  if (
    !process.env.JWT_SECRET ||
    process.env.JWT_SECRET.length < 32
  ) {
    throw new Error('JWT secret is missing or invalid');
  }

  await connectDB();
  await User.init();

  const existing = await User.findOne({ email });

  if (!existing) {
    const adminCount = await User.countDocuments({
      role: 'SUPER_ADMIN'
    });

    if (adminCount > 0) {
      throw new Error('Super Admin already exists');
    }

    await User.create({
      name: 'NOMADS Administrator',
      email,
      password,
      role: 'SUPER_ADMIN'
    });

    console.log('[PASS] Super Admin created');
  } else {
    console.log('[INFO] Existing account preserved');
  }

  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const base = 'http://127.0.0.1:' + server.address().port;

  const health = await fetch(base + '/api/health');
  assert.equal(health.status, 200);

  console.log('[PASS] Health API');

  const unauthorized = await fetch(base + '/api/auth/me');
  assert.equal(unauthorized.status, 401);

  console.log('[PASS] Unauthorized access blocked');

  const login = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ email, password })
  });

  assert.equal(login.status, 200);

  const result = await login.json();

  assert.ok(result.token);
  assert.equal(result.user.role, 'SUPER_ADMIN');
  assert.equal(result.user.password, undefined);

  console.log('[PASS] Admin login');
  console.log('[PASS] Password protected');

  const headers = {
    Authorization: 'Bearer ' + result.token
  };

  const me = await fetch(base + '/api/auth/me', { headers });

  assert.equal(me.status, 200);
  console.log('[PASS] JWT verification');

  const admin = await fetch(
    base + '/api/auth/admin-check',
    { headers }
  );

  assert.equal(admin.status, 200);

  console.log('[PASS] Super Admin authorization');

  const invalidToken = await fetch(base + '/api/auth/me', {
    headers: {
      Authorization: 'Bearer invalid-token'
    }
  });

  assert.equal(invalidToken.status, 401);

  console.log('[PASS] Invalid token rejected');

  const wrongLogin = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      email,
      password: password + '-invalid'
    })
  });

  assert.equal(wrongLogin.status, 401);

  console.log('[PASS] Incorrect password rejected');
  console.log('[PASS] STEP 3.1 LIVE VERIFICATION COMPLETE');
}

verify()
  .catch(error => {
    const safeMessages = [
      'Configure valid admin email in .env',
      'Configure valid admin password in .env',
      'Valid MONGODB_URI required in .env',
      'JWT secret is missing or invalid',
      'Super Admin already exists'
    ];

    console.error(
      '[FAIL] ' + (
        safeMessages.includes(error.message)
          ? error.message
          : 'Database or authentication verification failed. Check configuration.'
      )
    );

    process.exitCode = 1;
  })
  .finally(async () => {
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }

    await mongoose.disconnect();
  });
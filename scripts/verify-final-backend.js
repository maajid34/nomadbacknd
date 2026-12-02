require('dotenv').config({ quiet: true });

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');
const { once } = require('node:events');

const connectDB = require('../src/config/db');
const User = require('../src/models/User');
const Program = require('../src/models/Program');
const Media = require('../src/models/Media');
const ActivityLog = require('../src/models/ActivityLog');
const app = require('../src/app');

const testId = crypto.randomUUID();

const editorEmail = testId + '-editor@example.invalid';
const viewerEmail = testId + '-viewer@example.invalid';

const slug = 'nomads-final-test-' + testId;
const mediaTitle = 'NOMADS_MEDIA_TEST_' + testId;

const password = crypto.randomBytes(24).toString('hex');
const secondPassword = crypto.randomBytes(24).toString('hex');
const thirdPassword = crypto.randomBytes(24).toString('hex');

let server;
let stage = 'Initialization';

let adminId;
let editorId;
let viewerId;
let programId;
let mediaId;

function tokenFor(user) {
  return jwt.sign(
    { tv: user.tokenVersion || 0 },
    process.env.JWT_SECRET,
    {
      subject: user._id.toString(),
      algorithm: 'HS256',
      issuer: 'nomads-api',
      audience: 'nomads-admin',
      expiresIn: '10m'
    }
  );
}

async function verify() {
  assert.equal(process.env.NODE_ENV, 'development');
  assert.equal(process.env.DB_NAME, 'nomodDB');

  stage = 'MongoDB connection';

  await connectDB();

  assert.equal(mongoose.connection.name, 'nomodDB');

  const admin = await User.findOne({
    role: 'SUPER_ADMIN',
    isActive: true
  });

  assert.ok(admin);

  adminId = admin._id;

  const adminToken = tokenFor(admin);

  server = app.listen(0, '127.0.0.1');

  await once(server, 'listening');

  const base = 'http://127.0.0.1:' +
    server.address().port + '/api';

  async function request(
    url, method, token, body, expected
  ) {
    stage = method + ' ' + url;

    const headers = {};

    if (token) {
      headers.Authorization = 'Bearer ' + token;
    }

    if (body !== undefined && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await fetch(base + url, {
      method,
      headers,
      body: body === undefined
        ? undefined
        : body instanceof FormData
          ? body
          : JSON.stringify(body)
    });

    const data = await response.json();

    assert.equal(response.status, expected);

    return data;
  }

  await request(
    '/health', 'GET', null, undefined, 200
  );

  await request(
    '/admin/dashboard', 'GET', null, undefined, 401
  );

  const dashboard = await request(
    '/admin/dashboard', 'GET', adminToken, undefined, 200
  );

  assert.ok(dashboard.data.content);
  assert.ok(dashboard.data.users);
  assert.ok(dashboard.data.media);
  assert.ok(dashboard.data.messages);

  console.log('[PASS] Dashboard statistics');

  const editor = await request(
    '/admin/users', 'POST', adminToken,
    {
      name: 'Temporary Editor',
      email: editorEmail,
      password,
      role: 'EDITOR'
    },
    201
  );

  editorId = editor.data._id;

  assert.equal(editor.data.password, undefined);

  const viewer = await request(
    '/admin/users', 'POST', adminToken,
    {
      name: 'Temporary Viewer',
      email: viewerEmail,
      password,
      role: 'VIEWER'
    },
    201
  );

  viewerId = viewer.data._id;

  console.log('[PASS] User creation and password protection');

  await request(
    '/admin/users', 'POST', adminToken,
    {
      name: 'Duplicate Test',
      email: editorEmail,
      password,
      role: 'EDITOR'
    },
    409
  );

  console.log('[PASS] Duplicate email protection');

  async function login(email, password) {
    const result = await request(
      '/auth/login', 'POST', null,
      { email, password }, 200
    );

    assert.ok(result.token);

    return result.token;
  }

  let editorToken = await login(editorEmail, password);
  const viewerToken = await login(viewerEmail, password);

  await request(
    '/admin/users', 'GET', editorToken, undefined, 403
  );

  await request(
    '/admin/programs', 'GET', viewerToken, undefined, 403
  );

  await request(
    '/admin/media', 'GET', viewerToken, undefined, 403
  );

  const viewerDashboard = await request(
    '/admin/dashboard', 'GET', viewerToken, undefined, 200
  );

  assert.equal(viewerDashboard.data.users, undefined);
  assert.equal(viewerDashboard.data.messages, undefined);

  console.log('[PASS] Editor and Viewer permissions');

  const program = await request(
    '/admin/programs', 'POST', editorToken,
    {
      title: 'Temporary Final Verification',
      slug,
      description: 'Temporary record',
      status: 'DRAFT'
    },
    201
  );

  programId = program.data._id;

  await request(
    '/public/programs/' + slug,
    'GET', null, undefined, 404
  );

  await request(
    '/admin/programs/' + programId,
    'PATCH', editorToken,
    { status: 'PUBLISHED' },
    200
  );

  await request(
    '/public/programs/' + slug,
    'GET', null, undefined, 200
  );

  await request(
    '/admin/programs/' + programId,
    'PATCH', editorToken,
    { status: 'DRAFT' },
    200
  );

  await request(
    '/public/programs/' + slug,
    'GET', null, undefined, 404
  );

  console.log('[PASS] Publish and unpublish');

  await request(
    '/admin/programs/' + programId,
    'DELETE', editorToken, undefined, 403
  );

  console.log('[PASS] Editor deletion restriction');

  stage = 'Media reference protection';

  const image = await sharp({
    create: {
      width: 320,
      height: 240,
      channels: 3,
      background: '#183326'
    }
  }).png().toBuffer();

  const form = new FormData();

  form.append(
    'file',
    new Blob([image], { type: 'image/png' }),
    'test.png'
  );

  form.append('title', mediaTitle);
  form.append('category', 'general');

  const uploaded = await request(
    '/admin/media/upload',
    'POST', editorToken, form, 201
  );

  mediaId = uploaded.data._id;

  await request(
    '/admin/programs/' + programId,
    'PATCH', editorToken,
    { coverImage: mediaId },
    200
  );

  await request(
    '/admin/programs/' + programId,
    'PATCH', editorToken,
    { status: 'PUBLISHED' },
    400
  );

  await request(
    '/admin/media/' + mediaId,
    'PATCH', editorToken,
    { visibility: 'PUBLIC' },
    403
  );

  await request(
    '/admin/media/' + mediaId,
    'PATCH', adminToken,
    { visibility: 'PUBLIC' },
    200
  );

  await request(
    '/admin/programs/' + programId,
    'PATCH', editorToken,
    { status: 'PUBLISHED' },
    200
  );

  await request(
    '/admin/media/' + mediaId,
    'DELETE', adminToken, undefined, 409
  );

  await request(
    '/admin/media/' + mediaId,
    'PATCH', adminToken,
    { visibility: 'PRIVATE' },
    409
  );

  console.log('[PASS] Linked media protection');
  console.log('[PASS] Private media publishing blocked');

  await request(
    '/admin/programs/' + programId,
    'DELETE', adminToken, undefined, 200
  );

  await request(
    '/admin/users/' + editorId,
    'PATCH', adminToken,
    { isActive: false },
    200
  );

  await request(
    '/auth/me', 'GET', editorToken, undefined, 401
  );

  await request(
    '/admin/users/' + editorId,
    'PATCH', adminToken,
    { isActive: true },
    200
  );

  await request(
    '/auth/me', 'GET', editorToken, undefined, 401
  );

  console.log('[PASS] Account deactivation and token invalidation');

  editorToken = await login(editorEmail, password);

  await request(
    '/admin/users/' + editorId + '/reset-password',
    'POST', adminToken,
    { newPassword: secondPassword },
    200
  );

  await request(
    '/auth/me', 'GET', editorToken, undefined, 401
  );

  await request(
    '/auth/login', 'POST', null,
    { email: editorEmail, password },
    401
  );

  editorToken = await login(editorEmail, secondPassword);

  console.log('[PASS] Admin password reset');

  await request(
    '/auth/change-password',
    'POST', editorToken,
    {
      currentPassword: secondPassword,
      newPassword: thirdPassword
    },
    200
  );

  await request(
    '/auth/me', 'GET', editorToken, undefined, 401
  );

  await login(editorEmail, thirdPassword);

  console.log('[PASS] Account password change');

  await request(
    '/admin/users/' + adminId,
    'PATCH', adminToken,
    { isActive: false },
    403
  );

  console.log('[PASS] Super Admin account protected');

  await request(
    '/admin/users', 'GET', adminToken, undefined, 200
  );

  console.log('[PASS] User management API');
  console.log('[PASS] FINAL BACKEND API TESTS COMPLETE');
}

async function cleanup() {
  if (server) {
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }

  sharp.cache(false);

  if (mongoose.connection.readyState !== 1) return;

  await Program.deleteMany({ slug });

  const users = await User.find({
    email: {
      $in: [editorEmail, viewerEmail]
    }
  });

  const ids = users.map(user => user._id);

  await ActivityLog.deleteMany({
    user: { $in: ids }
  });

  const resources = [];

  for (const id of [
    editorId,
    viewerId
  ].filter(Boolean)) {
    resources.push('/api/admin/users/' + id);
    resources.push('/api/admin/users/' + id + '/reset-password');
  }

  if (programId) {
    resources.push('/api/admin/programs/' + programId);
  }

  if (adminId && resources.length) {
    await ActivityLog.deleteMany({
      user: adminId,
      resource: { $in: resources }
    });
  }

  await User.deleteMany({
    email: {
      $in: [editorEmail, viewerEmail]
    }
  });

  console.log('[PASS] Temporary users and content cleaned');
  console.log('[INFO] Media cleanup delegated to separate process');
}

verify()
  .catch(error => {
    console.error('[FAIL] Stage:', stage);
    console.error('[FAIL] Error:', error.name);

    if (error.name === 'AssertionError') {
      if (typeof error.expected === 'number') {
        console.error('Expected:', error.expected);
      }

      if (typeof error.actual === 'number') {
        console.error('Actual:', error.actual);
      }
    }

    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await cleanup();
    } catch (error) {
      console.error('[FAIL] Cleanup:', error.name);
      console.error('[FAIL] Code:', error.code || 'N/A');

      process.exitCode = 1;
    } finally {
      await mongoose.disconnect();
    }
  });
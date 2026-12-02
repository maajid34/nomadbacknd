require('dotenv').config({ quiet: true });

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');
const { once } = require('node:events');

const connectDB = require('../src/config/db');
const User = require('../src/models/User');
const Media = require('../src/models/Media');
const Message = require('../src/models/Message');
const ActivityLog = require('../src/models/ActivityLog');
const storage = require('../src/services/mediaStorage');
const { getUsage } = require('../src/services/mediaUsage');
const app = require('../src/app');

let server;
let admin;
let mediaId;
let messageId;
let stage = 'Initialization';

const testId = crypto.randomUUID();
const title = 'NOMADS_MEDIA_TEST_' + testId;
const email = testId + '@example.invalid';

async function removeTestRecord(record) {
  const db = mongoose.connection.db;

  if ((await getUsage(record._id)).length) {
    throw new Error('Test media has content references');
  }

  for (const relative of [
    record.relativePath,
    record.thumbnailPath
  ]) {
    if (!relative) continue;

    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        await storage.removeFile(relative);
        break;
      } catch (error) {
        if (attempt === 9) throw error;

        await new Promise(resolve =>
          setTimeout(resolve, 500)
        );
      }
    }
  }

  const testEmail = record.title.replace(
    'NOMADS_MEDIA_TEST_', ''
  ) + '@example.invalid';

  const messages = await db.collection('messages').find({
    email: testEmail,
    fullName: 'Temporary Test',
    message: 'Temporary verification message'
  }).toArray();

  const resources = [
    '/api/admin/media/' + record._id
  ];

  for (const message of messages) {
    resources.push('/api/admin/messages/' + message._id);

    await db.collection('messages').deleteOne({
      _id: message._id,
      email: testEmail
    });
  }

  await db.collection('activitylogs').deleteMany({
    user: record.uploadedBy,
    resource: { $in: resources }
  });

  await db.collection('media').deleteOne({
    _id: record._id,
    title: record.title
  });
}

async function verify() {
  stage = 'Database connection';

  assert.equal(process.env.NODE_ENV, 'development');
  assert.equal(process.env.DB_NAME, 'nomodDB');

  await connectDB();

  assert.equal(mongoose.connection.name, 'nomodDB');

  admin = await User.findOne({
    role: 'SUPER_ADMIN',
    isActive: true
  });

  assert.ok(admin);

  console.log('[PASS] Database and existing admin verified');

  stage = 'Previous test cleanup';

  const oldId = new mongoose.Types.ObjectId(
    '6b0e84d4418f3917434019dc'
  );

  const old = await mongoose.connection.db
    .collection('media').findOne({
      _id: oldId,
      title: /^NOMADS_MEDIA_TEST_/
    });

  if (old) {
    const expected = '0f304900-d5f7-4983-b026-e361e069b213.webp';

    assert.equal(
      old.relativePath.replace(/\\/g, '/'),
      'general/' + expected
    );

    assert.equal(
      old.thumbnailPath.replace(/\\/g, '/'),
      'thumbnails/' + expected
    );

    await removeTestRecord(old);

    console.log('[PASS] Previous test media and message cleaned');
  } else {
    console.log('[INFO] Previous test media already absent');
  }

  stage = 'Temporary API server';

  const token = jwt.sign({ tv: admin.tokenVersion || 0 }, process.env.JWT_SECRET, {
    subject: admin._id.toString(),
    algorithm: 'HS256',
    issuer: 'nomads-api',
    audience: 'nomads-admin',
    expiresIn: '5m'
  });

  const headers = {
    Authorization: 'Bearer ' + token
  };

  const jsonHeaders = {
    ...headers,
    'Content-Type': 'application/json'
  };

  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const base = 'http://127.0.0.1:' +
    server.address().port + '/api';

  async function expect(url, options, status) {
    stage = (options?.method || 'GET') + ' ' + url;

    const response = await fetch(base + url, options);
    const data = Buffer.from(await response.arrayBuffer());

    assert.equal(response.status, status);

    return {
      data,
      json: () => JSON.parse(data.toString())
    };
  }

  await expect('/health', {}, 200);
  await expect('/admin/media', {}, 401);

  console.log('[PASS] Health and unauthorized access protection');

  const image = await sharp({
    create: {
      width: 640,
      height: 480,
      channels: 3,
      background: '#183326'
    }
  }).png().toBuffer();

  const form = new FormData();

  form.append('file',
    new Blob([image], { type: 'image/png' }),
    'test.png'
  );

  form.append('title', title);
  form.append('category', 'general');

  const uploaded = await expect('/admin/media/upload', {
    method: 'POST',
    headers,
    body: form
  }, 201);

  const record = uploaded.json().data;
  mediaId = record._id;

  assert.equal(record.mimeType, 'image/webp');
  assert.equal(record.visibility, 'PRIVATE');

  console.log('[PASS] Image upload and compression');

  await expect(
    '/public/media/' + mediaId + '/file',
    {},
    404
  );

  console.log('[PASS] Private media protection');

  const thumbnail = await expect(
    '/admin/media/' + mediaId + '/thumbnail',
    { headers },
    200
  );

  const metadata = await sharp(thumbnail.data).metadata();

  assert.ok(metadata.width <= 400);
  assert.ok(metadata.height <= 300);

  console.log('[PASS] Thumbnail generation');

  await expect('/admin/media/' + mediaId, {
    method: 'PATCH',
    headers: jsonHeaders,
    body: JSON.stringify({ visibility: 'PUBLIC' })
  }, 200);

  await expect(
    '/public/media/' + mediaId + '/file',
    {},
    200
  );

  console.log('[PASS] Public media delivery');

  const invalid = new FormData();

  invalid.append(
    'file',
    new Blob(['Not an image'], { type: 'image/png' }),
    'fake.png'
  );

  await expect('/admin/media/upload', {
    method: 'POST',
    headers,
    body: invalid
  }, 415);

  console.log('[PASS] Fake image rejected');

  const usage = await expect(
    '/admin/media/' + mediaId + '/usage',
    { headers },
    200
  );

  assert.equal(usage.json().count, 0);

  console.log('[PASS] Media usage API');

  await expect('/public/contact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Temporary Test',
      email,
      topic: 'General Enquiry',
      message: 'Temporary verification message'
    })
  }, 201);

  const message = await Message.findOne({ email });

  assert.ok(message);
  messageId = message._id;

  await expect('/admin/messages', {}, 401);
  await expect('/admin/messages', { headers }, 200);

  await expect('/admin/messages/' + messageId, {
    method: 'PATCH',
    headers: jsonHeaders,
    body: JSON.stringify({ status: 'READ' })
  }, 200);

  console.log('[PASS] Contact messages and protected inbox');

  await expect('/admin/media/' + mediaId, {
    method: 'DELETE',
    headers
  }, 200);

  await expect(
    '/public/media/' + mediaId + '/file',
    {},
    404
  );

  console.log('[PASS] Media archive');

  stage = 'Activity log verification';

  let logged = false;

  for (let attempt = 0; attempt < 30; attempt++) {
    if (await ActivityLog.exists({
      user: admin._id,
      action: 'DELETE',
      resource: '/api/admin/media/' + mediaId
    })) {
      logged = true;
      break;
    }

    await new Promise(resolve => setTimeout(resolve, 300));
  }

  assert.ok(logged);

  await expect('/admin/activity-logs', { headers }, 200);

  console.log('[PASS] Activity logging');
  console.log('[PASS] All media API tests complete');
}

async function cleanup() {
  if (server) {
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }

  sharp.cache(false);

  console.log(
    '[INFO] File cleanup delegated to separate process'
  );
}
verify()
  .catch(error => {
    console.error('[FAIL] Stage: ' + stage);
    console.error('[FAIL] Type: ' + error.name);
    console.error('[FAIL] Code: ' + (error.code || 'N/A'));

    if (error.name === 'AssertionError') {
      if (typeof error.expected === 'number') {
        console.error('Expected: ' + error.expected);
      }

      if (typeof error.actual === 'number') {
        console.error('Actual: ' + error.actual);
      }
    }

    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await cleanup();
    } catch (error) {
      console.error('[FAIL] Cleanup type: ' + error.name);
      console.error('[FAIL] Cleanup code: ' + (error.code || 'N/A'));

      process.exitCode = 1;
    } finally {
      await mongoose.disconnect();
    }
  });
const path = require('node:path');

require('dotenv').config({
  path: path.join(__dirname, '..', '.env'),
  quiet: true
});

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { once } = require('node:events');

const connectDB = require('../src/config/db');
const User = require('../src/models/User');
const app = require('../src/app');

const modules = [
  ['home', require('../src/models/HomeContent')],
  ['about', require('../src/models/AboutContent')],
  ['programs', require('../src/models/Program')],
  ['projects', require('../src/models/Project')],
  ['news', require('../src/models/News')],
  ['locations', require('../src/models/Location')],
  ['settings', require('../src/models/WebsiteSettings')]
];

let server;
let currentCheck = 'Initialization';

const temporaryRecords = [];

async function verify() {
  currentCheck = 'Development environment';

  assert.equal(
    process.env.NODE_ENV,
    'development'
  );

  currentCheck = 'Database configuration';

  assert.equal(
    process.env.DB_NAME,
    'nomodDB'
  );

  currentCheck = 'MongoDB connection';

  await connectDB();

  assert.equal(
    mongoose.connection.name,
    process.env.DB_NAME
  );

  console.log(
    '[PASS] Correct database: ' +
    mongoose.connection.name
  );

  currentCheck = 'Active Super Admin';

  const admin = await User.findOne({
    role: 'SUPER_ADMIN',
    isActive: true
  });

  assert.ok(admin);

  console.log('[PASS] Existing Super Admin verified');

  const token = jwt.sign(
    { tv: admin.tokenVersion || 0 },
    process.env.JWT_SECRET,
    {
      subject: admin._id.toString(),
      algorithm: 'HS256',
      issuer: 'nomads-api',
      audience: 'nomads-admin',
      expiresIn: '5m'
    }
  );

  const headers = {
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json'
  };

  currentCheck = 'Temporary API server';

  server = app.listen(0, '127.0.0.1');

  await once(server, 'listening');

  const base = 'http://127.0.0.1:' +
    server.address().port + '/api';

  currentCheck = 'Health API';

  const health = await fetch(base + '/health');

  assert.equal(health.status, 200);

  console.log('[PASS] Health API');

  for (const [name, Model] of modules) {
    currentCheck = 'Database model: ' + name;

    await Model.init();

    console.log('[PASS] Model ready: ' + name);

    currentCheck = 'Public API: ' + name;

    const publicResponse = await fetch(
      base + '/public/' + name
    );

    assert.equal(publicResponse.status, 200);

    const publicData = await publicResponse.json();

    assert.equal(publicData.success, true);

    console.log('[PASS] Public API: ' + name);

    currentCheck = 'Unauthorized access: ' + name;

    const blocked = await fetch(
      base + '/admin/' + name
    );

    assert.equal(blocked.status, 401);

    console.log('[PASS] Protected admin API: ' + name);

    currentCheck = 'Authorized access: ' + name;

    const adminResponse = await fetch(
      base + '/admin/' + name,
      { headers }
    );

    assert.equal(adminResponse.status, 200);

    console.log('[PASS] Admin API: ' + name);
  }

  const collections = modules.filter(
    ([name]) => [
      'programs',
      'projects',
      'news',
      'locations'
    ].includes(name)
  );

  for (const [name, Model] of collections) {
    const suffix = crypto.randomUUID();
    const slug = 'nomads-api-test-' + suffix;

    const adminUrl = base + '/admin/' + name;
    const publicUrl = base + '/public/' + name;

    temporaryRecords.push({
      Model,
      slug
    });

    currentCheck = 'Create draft: ' + name;

    const create = await fetch(adminUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Temporary API Test ' + suffix,
        slug,
        description: 'Temporary verification record',
        status: 'DRAFT'
      })
    });

    assert.equal(create.status, 201);

    const result = await create.json();
    const id = result.data._id;

    assert.ok(id);

    console.log('[PASS] Create draft: ' + name);

    currentCheck = 'Draft protection: ' + name;

    const hidden = await fetch(
      publicUrl + '/' + slug
    );

    assert.equal(hidden.status, 404);

    console.log('[PASS] Draft hidden: ' + name);

    currentCheck = 'Read record: ' + name;

    const read = await fetch(
      adminUrl + '/' + id,
      { headers }
    );

    assert.equal(read.status, 200);

    console.log('[PASS] Read record: ' + name);

    currentCheck = 'Update record: ' + name;

    const edit = await fetch(
      adminUrl + '/' + id,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          description: 'Updated test record'
        })
      }
    );

    assert.equal(edit.status, 200);

    const edited = await edit.json();

    assert.equal(
      edited.data.description,
      'Updated test record'
    );

    console.log('[PASS] Update: ' + name);

    currentCheck = 'Input validation: ' + name;

    const invalid = await fetch(
      adminUrl + '/' + id,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          status: 'INVALID_STATUS'
        })
      }
    );

    assert.equal(invalid.status, 400);

    console.log('[PASS] Validation: ' + name);

    currentCheck = 'Protected fields: ' + name;

    const protectedField = await fetch(
      adminUrl + '/' + id,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          createdBy: 'invalid'
        })
      }
    );

    assert.equal(protectedField.status, 400);

    console.log('[PASS] Protected fields: ' + name);

    currentCheck = 'Delete record: ' + name;

    const remove = await fetch(
      adminUrl + '/' + id,
      {
        method: 'DELETE',
        headers
      }
    );

    assert.equal(remove.status, 200);

    assert.equal(
      await Model.countDocuments({ slug }),
      0
    );

    console.log('[PASS] Delete: ' + name);
  }

  console.log(
    '[PASS] CONTENT API VERIFICATION COMPLETE'
  );
}

verify()
  .catch(error => {
    console.error('[FAIL] Check: ' + currentCheck);
    console.error('[FAIL] Error type: ' + error.name);

    if (error.name === 'AssertionError') {
      const expected = error.expected;
      const actual = error.actual;

      if (
        typeof expected === 'number' ||
        typeof expected === 'boolean'
      ) {
        console.error('Expected: ' + expected);
      }

      if (
        typeof actual === 'number' ||
        typeof actual === 'boolean'
      ) {
        console.error('Actual: ' + actual);
      }
    }

    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (
        temporaryRecords.length &&
        mongoose.connection.readyState === 1
      ) {
        for (const { Model, slug } of temporaryRecords) {
          await Model.deleteMany({ slug });
        }

        console.log(
          '[PASS] Temporary test records cleaned'
        );
      }
    } catch {
      console.error('[FAIL] Test record cleanup failed');
      process.exitCode = 1;
    } finally {
      if (server) {
        await new Promise(
          resolve => server.close(resolve)
        );
      }

      await mongoose.disconnect();
    }
  });
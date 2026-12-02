require('dotenv').config({ quiet: true });

const mongoose = require('mongoose');
const fs = require('node:fs/promises');
const path = require('node:path');

const root = path.resolve(
  __dirname, '..',
  process.env.MEDIA_ROOT || 'uploads'
);

const pattern =
  /^NOMADS_MEDIA_TEST_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

const references = {
  homecontents: ['heroImage', 'heroImages'],
  aboutcontents: ['coverImage', 'profileDocument'],
  programs: ['coverImage', 'gallery'],
  projects: ['coverImage', 'gallery', 'documents'],
  news: ['coverImage', 'gallery', 'documents'],
  locations: ['coverImage'],
  websitesettings: ['logo', 'favicon']
};

async function main() {
  if (
    process.env.NODE_ENV !== 'development' ||
    process.env.DB_NAME !== 'nomodDB'
  ) {
    throw new Error('Unexpected database configuration');
  }

  await mongoose.connect(process.env.MONGODB_URI, {
    dbName: process.env.DB_NAME,
    serverSelectionTimeoutMS: 10000
  });

  if (mongoose.connection.name !== 'nomodDB') {
    throw new Error('Incorrect database');
  }

  console.log('[PASS] Correct database verified');

  const db = mongoose.connection.db;

  const records = await db.collection('media')
    .find({
      title: pattern,
      originalName: 'test.png',
      category: 'general',
      mediaType: 'IMAGE',
      mimeType: 'image/webp'
    }).toArray();

  console.log('Temporary media records:', records.length);

  for (const record of records) {
    for (const [collection, fields] of Object.entries(references)) {
      const linked = await db.collection(collection)
        .findOne({
          $or: fields.map(field => ({
            [field]: record._id
          }))
        });

      if (linked) {
        throw new Error('Test media is linked to content');
      }
    }

    if (!/^[a-f0-9-]{36}\.webp$/i.test(record.filename)) {
      throw new Error('Unexpected test filename');
    }

    const expected = [
      'general/' + record.filename,
      'thumbnails/' + record.filename
    ];

    for (const relative of [
      record.relativePath,
      record.thumbnailPath
    ]) {
      if (!relative) continue;

      const normalized = relative.replace(/\\/g, '/');

      if (!expected.includes(normalized)) {
        throw new Error('Unexpected test storage path');
      }

      const absolute = path.resolve(root, normalized);

      if (!absolute.startsWith(root + path.sep)) {
        throw new Error('Unsafe storage path');
      }

      let removed = false;

      for (let attempt = 0; attempt < 15; attempt++) {
        try {
          await fs.rm(absolute, { force: true });

          removed = true;
          break;

        } catch (error) {
          if (!['EBUSY', 'EPERM', 'EACCES']
              .includes(error.code)) {
            throw error;
          }

          if (attempt === 14) throw error;

          await new Promise(resolve =>
            setTimeout(resolve, 500)
          );
        }
      }

      if (!removed) {
        throw new Error('File removal incomplete');
      }

      console.log('[PASS] Temporary file removed');
    }

    const email = record.title.replace(
      'NOMADS_MEDIA_TEST_', ''
    ) + '@example.invalid';

    const messages = await db.collection('messages')
      .find({
        email,
        fullName: 'Temporary Test',
        message: 'Temporary verification message'
      }).toArray();

    for (const message of messages) {
      await db.collection('activitylogs').deleteMany({
        user: record.uploadedBy,
        resource: '/api/admin/messages/' + message._id
      });

      await db.collection('messages').deleteOne({
        _id: message._id,
        email
      });
    }

    await db.collection('activitylogs').deleteMany({
      user: record.uploadedBy,
      resource: '/api/admin/media/' + record._id
    });

    await db.collection('media').deleteOne({
      _id: record._id,
      title: record.title
    });

    console.log('[PASS] Temporary database records removed');
  }

  const remaining = await db.collection('media')
    .countDocuments({ title: pattern });

  console.log('Remaining test media:', remaining);

  if (remaining !== 0) {
    throw new Error('Unresolved test records remain');
  }

  console.log('[PASS] MEDIA CLEANUP COMPLETE');
}

main()
  .catch(error => {
    console.error('[FAIL] Cleanup type:', error.name);
    console.error('[FAIL] Cleanup code:', error.code || 'N/A');

    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
'use strict';

const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand
} = require('@aws-sdk/client-s3');

const crypto = require('node:crypto');

const categories = Object.freeze([
  'programs',
  'projects',
  'news'
]);

const requiredVariables = [
  'R2_ACCESS_KEY',
  'R2_SECRET_KEY',
  'R2_ENDPOINT',
  'R2_BUCKET_NAME',
  'R2_PUBLIC_URL'
];

let client = null;

function isConfigured() {
  return requiredVariables.every(
    key => Boolean(process.env[key]?.trim())
  );
}

function configuration() {

  if (!isConfigured()) {
    throw new Error('R2 configuration incomplete');
  }

  const endpoint = new URL(
    process.env.R2_ENDPOINT.trim()
  );

  const publicUrl = new URL(
    process.env.R2_PUBLIC_URL.trim()
  );

  if (
    endpoint.protocol !== 'https:' ||
    !endpoint.hostname.endsWith(
      '.r2.cloudflarestorage.com'
    ) ||
    endpoint.pathname !== '/' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new Error('Invalid R2 endpoint');
  }

  if (
    publicUrl.protocol !== 'https:' ||
    publicUrl.pathname !== '/' ||
    publicUrl.username ||
    publicUrl.password ||
    publicUrl.search ||
    publicUrl.hash
  ) {
    throw new Error('Invalid R2 public URL');
  }

  const bucket = process.env.R2_BUCKET_NAME.trim();

  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new Error('Invalid R2 bucket name');
  }

  return {
    endpoint: endpoint.origin,
    publicUrl: publicUrl.origin,
    bucket
  };
}

function getClient() {

  const config = configuration();

  if (!client) {

    client = new S3Client({
      region: 'auto',
      endpoint: config.endpoint,
      forcePathStyle: true,
      maxAttempts: 3,

      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',

      credentials: {
        accessKeyId:
          process.env.R2_ACCESS_KEY.trim(),

        secretAccessKey:
          process.env.R2_SECRET_KEY.trim()
      }
    });
  }

  return client;
}

function validateObjectKey(key) {

  if (
    typeof key !== 'string' ||
    key.length > 180 ||
    !/^(programs|projects|news)\/(?:thumbnails\/)?[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.webp$/.test(key)
  ) {
    throw new Error('Unsafe R2 object key');
  }

  return key;
}

function createObjectKey(category, thumbnail = false) {

  if (!categories.includes(category)) {
    throw new Error('Unsupported R2 category');
  }

  return validateObjectKey(
    category + '/' +
    (thumbnail ? 'thumbnails/' : '') +
    crypto.randomUUID() +
    '.webp'
  );
}

function getPublicUrl(key) {

  validateObjectKey(key);

  return configuration().publicUrl +
    '/' +
    key.split('/').map(encodeURIComponent).join('/');
}

async function uploadImage({
  key,
  buffer,
  visibility
}) {

  validateObjectKey(key);

  if (visibility !== 'PUBLIC') {
    throw new Error(
      'Only PUBLIC images may enter the public R2 bucket'
    );
  }

  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 12 ||
    buffer.length > 10 * 1024 * 1024
  ) {
    throw new Error('Invalid image buffer size');
  }

  if (
    buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    throw new Error('Expected optimized WebP image');
  }

  const { bucket } = configuration();

  const result = await getClient().send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: buffer,
      ContentType: 'image/webp',
      CacheControl: 'public, max-age=3600',
      IfNoneMatch: '*'
    }),
    {
      abortSignal: AbortSignal.timeout(60000)
    }
  );

  return {
    storageProvider: 'R2',
    objectKey: key,
    url: getPublicUrl(key),
    mimeType: 'image/webp',
    size: buffer.length,
    etag: result.ETag || null
  };
}

async function getObject(key) {

  validateObjectKey(key);

  const { bucket } = configuration();

  return getClient().send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: key
    }),
    {
      abortSignal: AbortSignal.timeout(30000)
    }
  );
}

async function objectExists(key) {

  validateObjectKey(key);

  const { bucket } = configuration();

  try {

    await getClient().send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: key
      }),
      {
        abortSignal: AbortSignal.timeout(30000)
      }
    );

    return true;

  } catch (error) {

    if (
      error.$metadata?.httpStatusCode === 404 ||
      error.name === 'NotFound' ||
      error.name === 'NoSuchKey'
    ) {
      return false;
    }

    throw error;
  }
}

async function deleteObject(key) {

  validateObjectKey(key);

  const { bucket } = configuration();

  await getClient().send(
    new DeleteObjectCommand({
      Bucket: bucket,
      Key: key
    }),
    {
      abortSignal: AbortSignal.timeout(30000)
    }
  );

  return true;
}

function closeClient() {

  if (client) {
    client.destroy();
    client = null;
  }
}

module.exports = {
  categories,
  isConfigured,
  getClient,
  validateObjectKey,
  createObjectKey,
  getPublicUrl,
  uploadImage,
  getObject,
  objectExists,
  deleteObject,
  closeClient
};

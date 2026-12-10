
'use strict';

// NOMADS_PUBLICATIONS_STORAGE_V1

const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand
} = require('@aws-sdk/client-s3');

const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs/promises');

const MAX_PDF_SIZE = 25 * 1024 * 1024;
const MAX_COVER_SIZE = 10 * 1024 * 1024;

const UUID_PATTERN =
  '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';

const pdfKeyPattern = new RegExp(
  '^publications/documents/' +
  UUID_PATTERN +
  '\\.pdf$'
);

const coverKeyPattern = new RegExp(
  '^publications/covers/' +
  UUID_PATTERN +
  '\\.webp$'
);

const draftPattern = new RegExp(
  '^' + UUID_PATTERN + '\\.pdf$'
);

let client = null;

function isEnabled() {
  return (
    process.env.R2_MEDIA_ENABLED === 'true' &&
    process.env.MEDIA_UPLOADS_DISABLED !== 'true'
  );
}

function configuration() {

  const required = [
    'R2_ACCESS_KEY',
    'R2_SECRET_KEY',
    'R2_ENDPOINT',
    'R2_BUCKET_NAME',
    'R2_PUBLIC_URL'
  ];

  if (!required.every(
    key => Boolean(process.env[key]?.trim())
  )) {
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

  const bucket =
    process.env.R2_BUCKET_NAME.trim();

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
    !(
      pdfKeyPattern.test(key) ||
      coverKeyPattern.test(key)
    )
  ) {
    throw new Error(
      'Unsafe publication object key'
    );
  }

  return key;
}

function createDocumentKey() {

  return validateObjectKey(
    'publications/documents/' +
    crypto.randomUUID() +
    '.pdf'
  );
}

function createCoverKey() {

  return validateObjectKey(
    'publications/covers/' +
    crypto.randomUUID() +
    '.webp'
  );
}

async function validatePdf(buffer) {

  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 20 ||
    buffer.length > MAX_PDF_SIZE
  ) {
    throw new Error('Invalid PDF size');
  }

  const header =
    buffer.toString('ascii', 0, 8);

  if (!/^%PDF-\d\.\d$/.test(header)) {
    throw new Error('Invalid PDF header');
  }

  const tail = buffer.subarray(
    Math.max(0, buffer.length - 2048)
  ).toString('latin1');

  if (!/%%EOF[\x00\t\n\f\r ]*$/.test(tail)) {
    throw new Error('Invalid PDF ending');
  }

  const {
    fileTypeFromBuffer
  } = await import('file-type');

  const detected = await fileTypeFromBuffer(
    buffer
  );

  if (detected?.mime !== 'application/pdf') {
    throw new Error('Unsupported document format');
  }

  return {
    mimeType: 'application/pdf',
    size: buffer.length
  };
}

function validateCover(buffer) {

  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 12 ||
    buffer.length > MAX_COVER_SIZE ||
    buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WEBP' ||
    buffer.readUInt32LE(4) + 8 !== buffer.length
  ) {
    throw new Error('Invalid WebP cover image');
  }

  return {
    mimeType: 'image/webp',
    size: buffer.length
  };
}

function stagingDirectory() {

  // Separate from public uploads and static assets.

  const configured =
    process.env.PUBLICATIONS_STAGING_DIR;

  return configured
    ? path.resolve(configured)
    : path.resolve(
        __dirname,
        '../../private-storage/publications'
      );
}

function resolveDraft(name) {

  if (
    typeof name !== 'string' ||
    !draftPattern.test(name)
  ) {
    throw new Error('Unsafe draft filename');
  }

  return path.join(stagingDirectory(), name);
}

async function stagePdf(buffer) {

  const metadata = await validatePdf(buffer);

  const name =
    crypto.randomUUID() + '.pdf';

  await fs.mkdir(
    stagingDirectory(),
    {
      recursive: true,
      mode: 0o700
    }
  );

  await fs.writeFile(
    resolveDraft(name),
    buffer,
    {
      flag: 'wx',
      mode: 0o600
    }
  );

  return {
    stagingName: name,
    ...metadata
  };
}

async function readDraft(name) {

  const file = resolveDraft(name);
  const info = await fs.stat(file);

  if (
    !info.isFile() ||
    info.size > MAX_PDF_SIZE
  ) {
    throw new Error('Invalid staged document');
  }

  const buffer = await fs.readFile(file);

  await validatePdf(buffer);

  return buffer;
}

async function removeDraft(name) {

  await fs.unlink(resolveDraft(name));
}

function publicUrlFor(key) {

  validateObjectKey(key);

  return configuration().publicUrl +
    '/' +
    key.split('/').map(encodeURIComponent).join('/');
}

async function uploadPublishedPdf({
  key,
  buffer,
  visibility
}) {

  if (!isEnabled()) {
    throw new Error('Publication uploads disabled');
  }

  if (visibility !== 'PUBLIC') {
    throw new Error(
      'Only approved public PDFs may enter R2'
    );
  }

  if (!pdfKeyPattern.test(key || '')) {
    throw new Error('Invalid PDF object key');
  }

  const metadata = await validatePdf(buffer);
  const { bucket } = configuration();

  const result = await getClient().send(

    new PutObjectCommand({

      Bucket: bucket,
      Key: key,
      Body: buffer,

      ContentType: 'application/pdf',

      ContentDisposition:
        'attachment; filename="publication.pdf"',

      CacheControl:
        'private, no-store, max-age=0',

      IfNoneMatch: '*'
    }),

    {
      abortSignal: AbortSignal.timeout(60000)
    }
  );

  return {
    storageProvider: 'R2',
    objectKey: key,
    url: publicUrlFor(key),
    ...metadata,
    etag: result.ETag || null
  };
}

async function uploadPublishedCover({
  key,
  buffer,
  visibility
}) {

  if (!isEnabled()) {
    throw new Error('Publication uploads disabled');
  }

  if (visibility !== 'PUBLIC') {
    throw new Error('Cover must be approved for publication');
  }

  if (!coverKeyPattern.test(key || '')) {
    throw new Error('Invalid cover object key');
  }

  const metadata = validateCover(buffer);
  const { bucket } = configuration();

  const result = await getClient().send(

    new PutObjectCommand({

      Bucket: bucket,
      Key: key,
      Body: buffer,
      ContentType: 'image/webp',
      CacheControl: 'no-store, max-age=0',
      IfNoneMatch: '*'
    }),

    {
      abortSignal: AbortSignal.timeout(60000)
    }
  );

  return {
    storageProvider: 'R2',
    objectKey: key,
    url: publicUrlFor(key),
    ...metadata,
    etag: result.ETag || null
  };
}

async function getObject(key) {

  validateObjectKey(key);

  return getClient().send(

    new GetObjectCommand({
      Bucket: configuration().bucket,
      Key: key
    }),

    {
      abortSignal: AbortSignal.timeout(30000)
    }
  );
}

async function objectExists(key) {

  validateObjectKey(key);

  try {

    await getClient().send(

      new HeadObjectCommand({
        Bucket: configuration().bucket,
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

  // Internal use only. Never expose directly
  // as an unauthenticated endpoint.

  validateObjectKey(key);

  await getClient().send(

    new DeleteObjectCommand({
      Bucket: configuration().bucket,
      Key: key
    }),

    {
      abortSignal: AbortSignal.timeout(30000)
    }
  );
}

module.exports = {
  MAX_PDF_SIZE,
  MAX_COVER_SIZE,
  isEnabled,
  validatePdf,
  validateCover,
  validateObjectKey,
  createDocumentKey,
  createCoverKey,
  stagePdf,
  readDraft,
  removeDraft,
  publicUrlFor,
  uploadPublishedPdf,
  uploadPublishedCover,
  getObject,
  objectExists,
  deleteObject
};

const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');

const root = path.resolve(
  __dirname,
  '..',
  '..',
  process.env.MEDIA_ROOT || 'uploads'
);

const categories = [
  'branding', 'hero', 'programs',
  'projects', 'news', 'gallery',
  'documents', 'videos', 'general'
];

for (const folder of [
  ...categories, 'thumbnails', 'temporary'
]) {
  fs.mkdirSync(path.join(root, folder), {
    recursive: true
  });
}

function resolveFile(relative) {
  const absolute = path.resolve(root, relative);

  if (!absolute.startsWith(root + path.sep)) {
    throw new Error('Unsafe media path');
  }

  return absolute;
}

async function removeFile(relative) {
  if (!relative) return;

  await fsp.rm(resolveFile(relative), {
    force: true,
    maxRetries: 5,
    retryDelay: 300
  });
}

module.exports = {
  root, categories, resolveFile, removeFile
};
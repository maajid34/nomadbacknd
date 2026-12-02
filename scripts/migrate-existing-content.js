const path = require('node:path');

require('dotenv').config({
  path: path.resolve(__dirname, '../.env'),
  quiet: true
});

const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const sharp = require('sharp');

const { pathToFileURL } = require('node:url');

const connectDB = require('../src/config/db');
const User = require('../src/models/User');
const Media = require('../src/models/Media');
const HomeContent = require('../src/models/HomeContent');
const AboutContent = require('../src/models/AboutContent');
const Program = require('../src/models/Program');
const Project = require('../src/models/Project');
const Location = require('../src/models/Location');
const WebsiteSettings = require('../src/models/WebsiteSettings');

const validateMediaReferences =
  require('../src/services/validateMediaReferences');

const storage = require('../src/services/mediaStorage');

const frontend = path.resolve(
  __dirname, '../../frontend'
);

let admin;
let stage = 'Initialization';

const createdRecords = [];
const createdFiles = [];

sharp.cache(false);

function slugify(value) {
  return String(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeText(value) {
  return String(value || '')
    .replaceAll('\u00e2\u20ac\u2122', '\u2019')
    .replaceAll('\u00e2\u20ac\u0153', '\u201c')
    .replaceAll('\u00e2\u20ac\u009d', '\u201d');
}

async function importSource(file) {
  const url = pathToFileURL(
    path.join(frontend, 'src/data', file)
  );

  return import(url.href);
}

async function saveRecord(Model, filter, data) {
  const existing = await Model.findOne(filter);

  if (existing) {
    console.log(
      '[SKIP] Existing ' + Model.modelName +
      ': ' + (existing.title || existing.key)
    );

    return existing;
  }

  const payload = {
    ...data,
    ...filter,
    status: 'PUBLISHED',
    createdBy: admin._id,
    updatedBy: admin._id
  };

  await validateMediaReferences(Model, payload);

  const record = await Model.create(payload);

  createdRecords.push({
    model: Model.modelName,
    id: record._id.toString()
  });

  console.log(
    '[PASS] Imported ' + Model.modelName +
    ': ' + (record.title || record.key)
  );

  return record;
}

async function importImage(source, title, category, altText) {
  const originalName = path.basename(source);

  const content = await fs.readFile(source);

  const hash = crypto.createHash('sha256')
    .update(content)
    .digest('hex');

  const filename = 'migration-' + hash + '.webp';

  const existing = await Media.findOne({
    filename
  }).select('+relativePath +thumbnailPath');

  if (existing) {
    if (
      existing.archived ||
      existing.visibility !== 'PUBLIC'
    ) {
      throw new Error(
        'Existing imported media requires review: ' + title
      );
    }

    await fs.access(
      storage.resolveFile(existing.relativePath)
    );

    await fs.access(
      storage.resolveFile(existing.thumbnailPath)
    );

    console.log('[SKIP] Existing media: ' + title);

    return existing._id;
  }

  const relativePath = category + '/' + filename;
  const thumbnailPath = 'thumbnails/' + filename;

  const destination = storage.resolveFile(relativePath);
  const thumbnail = storage.resolveFile(thumbnailPath);

  for (const file of [destination, thumbnail]) {
    try {
      await fs.access(file);

      throw new Error(
        'Unexpected existing file: ' + path.basename(file)
      );
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  createdFiles.push(relativePath);

  await sharp(content, {
    limitInputPixels: 40000000
  })
    .rotate()
    .resize({
      width: 1920,
      height: 1920,
      fit: 'inside',
      withoutEnlargement: true
    })
    .webp({ quality: 90 })
    .toFile(destination);

  createdFiles.push(thumbnailPath);

  const imageBuffer = await fs.readFile(destination);

  await sharp(imageBuffer)
    .resize({
      width: 400,
      height: 300,
      fit: 'inside',
      withoutEnlargement: true
    })
    .webp({ quality: 80 })
    .toFile(thumbnail);

  const stat = await fs.stat(destination);

  const media = await Media.create({
    title,
    originalName,
    filename,
    relativePath,
    thumbnailPath,
    mimeType: 'image/webp',
    mediaType: 'IMAGE',
    category,
    size: stat.size,
    altText,
    visibility: 'PUBLIC',
    archived: false,
    uploadedBy: admin._id
  });

  createdRecords.push({
    model: 'Media',
    id: media._id.toString()
  });

  console.log('[PASS] Media imported: ' + title);

  return media._id;
}

async function main() {
  assert.equal(process.env.NODE_ENV, 'development');
  assert.equal(process.env.DB_NAME, 'nomodDB');

  stage = 'Database connection';

  await connectDB();

  assert.equal(mongoose.connection.name, 'nomodDB');

  admin = await User.findOne({
    role: 'SUPER_ADMIN',
    isActive: true
  });

  assert.ok(admin, 'Active Super Admin required');

  console.log('[PASS] Database and Super Admin verified');

  stage = 'Reading existing frontend data';

  const { programs } = await importSource('programs.js');

  const { programDetails } =
    await importSource('programDetails.js');

  const { projects } = await importSource('projects.js');

  const { counties } = await importSource('counties.js');

  assert.equal(programs.length, 6);
  assert.equal(projects.length, 3);
  assert.equal(counties.length, 5);

  console.log('[PASS] Existing programs: ' + programs.length);
  console.log('[PASS] Existing projects: ' + projects.length);
  console.log('[PASS] Existing counties: ' + counties.length);

  for (const project of projects) {
    for (const image of project.images || []) {
      if (path.basename(image.file) !== image.file) {
        throw new Error('Invalid source image path');
      }

      await fs.access(path.join(
        frontend, 'public/images', image.file
      ));
    }
  }

  await fs.access(path.join(
    frontend, 'public/images/nomads-hero.jpg'
  ));

  await fs.access(path.join(
    frontend, 'src/assets/logo.png'
  ));

  console.log('[PASS] Source images verified');

  stage = 'Media migration';

  const logoId = await importImage(
    path.join(frontend, 'src/assets/logo.png'),
    'NOMADS Organization Logo',
    'branding',
    'Nomads Integration Support Programme logo'
  );

  const heroId = await importImage(
    path.join(frontend, 'public/images/nomads-hero.jpg'),
    'NOMADS Homepage Hero',
    'hero',
    'Illustration of community members collecting water in northern Kenya'
  );

  stage = 'Programs migration';

  const programIds = new Map();

  for (const [index, program] of programs.entries()) {
    const slug = slugify(program.title);

    const detail = programDetails[slug] || {};

    const overview = [
      ...(detail.overview || []),
      ...(detail.note ? [detail.note] : [])
    ].map(normalizeText).join('\n\n');

    const saved = await saveRecord(
      Program,
      { slug },
      {
        title: program.title,
        description: normalizeText(program.description),
        overview,
        keyActivities: (detail.activities || [])
          .map(normalizeText),
        order: index + 1,
        featured: true
      }
    );

    programIds.set(program.title, saved._id);
  }

  stage = 'Projects migration';

  for (const project of projects) {
    const imageIds = [];

    for (const image of project.images || []) {
      const id = await importImage(
        path.join(
          frontend,
          'public/images',
          image.file
        ),
        project.title + ' - ' + image.file,
        'projects',
        image.alt || project.title
      );

      imageIds.push(id);
    }

    const programId = programIds.get(project.sector);

    assert.ok(
      programId,
      'Project program mapping missing'
    );

    await saveRecord(
      Project,
      { slug: slugify(project.title) },
      {
        title: project.title,
        program: programId,
        description: normalizeText(project.description),
        overview: normalizeText(project.body),
        coverImage: imageIds[0] || null,
        gallery: imageIds,
        featured: true
      }
    );
  }

  const mission =
    'To improve agricultural production, access to education, water, healthcare, sanitation services and alleviate poverty.';

  const vision =
    'To contribute to the sustainable development of communities living in the northern part of Kenya.';

  const values = [
    'Transparency & Accountability',
    'Sustainability',
    'Honesty',
    'Community Participation',
    'Innovation'
  ].map(title => ({ title }));

  const objectives = [
    'Improve livelihoods and well-being for communities in arid and semi-arid areas.',
    'Raise community awareness of communicable diseases.',
    'Promote food security across northern Kenya.',
    'Help communities start enterprises that increase productivity, reduce poverty and create wealth.',
    'Establish community programmes that can sustain themselves.'
  ];

  stage = 'About Us migration';

  await saveRecord(
    AboutContent,
    { key: 'main' },
    {
      organizationName:
        'Nomads Integration Support Programme',

      shortName: 'NISP',

      overview:
        'Nomads Integration Support Programme (NISP) is a non-governmental organisation registered in Kenya and based in Marsabit South.',

      history:
        'NISP was founded to support underserved communities in northern Kenya\u2019s arid and semi-arid lands. We work with communities to improve access to essential services and strengthen livelihoods.',

      mission,
      vision,
      coreValues: values,
      objectives,

      focusAreas: programs.map(item => item.title)
    }
  );

  stage = 'Homepage migration';

  await saveRecord(
    HomeContent,
    { key: 'main' },
    {
      heroTitle:
        'Supporting communities in northern Kenya',

      heroSubtitle:
        'Nomads Integration Support Programme works with communities to improve access to water, education and healthcare, and strengthen livelihoods.',

      heroImage: heroId,
      heroImages: [heroId],

      primaryButtonText: 'Explore Our Work',
      primaryButtonLink: '/projects',

      secondaryButtonText: 'Partner With Us',
      secondaryButtonLink: '/contact',

      mission,
      vision,
      coreValues: values
    }
  );

  stage = 'Locations migration';

  const mapReferences = {
    Marsabit: {
      town: 'Marsabit',
      latitude: 2.33,
      longitude: 37.99
    },

    Samburu: {
      town: 'Maralal',
      latitude: 1.10,
      longitude: 36.70
    },

    Isiolo: {
      town: 'Isiolo',
      latitude: 0.35,
      longitude: 37.58
    },

    Garissa: {
      town: 'Garissa',
      latitude: -0.45,
      longitude: 39.65
    },

    Wajir: {
      town: 'Wajir',
      latitude: 1.75,
      longitude: 40.06
    }
  };

  for (const [index, county] of counties.entries()) {
    const point = mapReferences[county];

    assert.ok(point, 'Missing county map reference');

    await saveRecord(
      Location,
      { slug: slugify(county) },
      {
        title: county,
        county,
        country: 'Kenya',
        latitude: point.latitude,
        longitude: point.longitude,
        description: 'Map reference: ' + point.town + ' town',
        order: index + 1
      }
    );
  }

  stage = 'Website settings migration';

  await saveRecord(
    WebsiteSettings,
    { key: 'main' },
    {
      organizationName:
        'Nomads Integration Support Programme',

      shortName: 'NISP',

      logo: logoId,

      email: 'nomadsintegrationsp@gmail.com',
      phone: '+254723471898',
      address: 'Marsabit South, Kenya',

      footerText:
        'Working with communities in northern Kenya.'
    }
  );

  stage = 'Database verification';

  console.log('\n[DATABASE CONTENT TOTALS]');

  for (const Model of [
    Program,
    Project,
    HomeContent,
    AboutContent,
    Location,
    WebsiteSettings,
    Media
  ]) {
    const count = await Model.countDocuments();

    console.log(Model.modelName + ': ' + count);
  }

  for (const program of programs) {
    assert.ok(await Program.exists({
      slug: slugify(program.title)
    }));
  }

  for (const project of projects) {
    const record = await Project.findOne({
      slug: slugify(project.title)
    });

    assert.ok(record);

    await validateMediaReferences(
      Project,
      record.toObject()
    );
  }

  assert.ok(await AboutContent.exists({ key: 'main' }));
  assert.ok(await HomeContent.exists({ key: 'main' }));
  assert.ok(await WebsiteSettings.exists({ key: 'main' }));

  for (const county of counties) {
    assert.ok(await Location.exists({
      slug: slugify(county)
    }));
  }

  console.log('[PASS] Existing content migration verified');
  console.log('[PASS] Existing records not overwritten');
  console.log('[PASS] Sample news not migrated');
  console.log('[PASS] Original frontend source preserved');

  console.log('New records created: ' + createdRecords.length);
}

main()
  .catch(error => {
    console.error('[FAIL] Migration stage: ' + stage);
    console.error('[FAIL] Error type: ' + error.name);
    console.error('[FAIL] Error: ' + error.message);

    console.error(
      '[INFO] Successfully imported records preserved'
    );

    process.exitCode = 1;
  })
  .finally(async () => {
    const manifest = {
      database: 'nomodDB',
      date: new Date().toISOString(),
      createdRecords,
      createdFiles
    };

    try {
      const folder = path.resolve(
        __dirname, '../../backups'
      );

      await fs.mkdir(folder, { recursive: true });

      const filename =
        'content_migration_' +
        Date.now() +
        '.json';

      await fs.writeFile(
        path.join(folder, filename),
        JSON.stringify(manifest, null, 2)
      );

      console.log('[PASS] Migration manifest saved: ' + filename);
    } catch (error) {
      console.error('[WARN] Migration manifest unavailable');
      process.exitCode = 1;
    }

    await mongoose.disconnect();
  });
const definitions = {
  HomeContent: ['heroImage', 'heroImages'],
  AboutContent: ['coverImage', 'profileDocument'],
  Program: ['coverImage', 'gallery'],
  Project: ['coverImage', 'gallery', 'documents'],
  News: ['coverImage', 'gallery', 'documents'],
  Location: ['coverImage'],
  WebsiteSettings: ['logo', 'favicon']
};

async function getUsage(id) {
  const data = [];

  for (const [name, fields] of Object.entries(definitions)) {
    const Model = require('../models/' + name);

    const records = await Model.find({
      $or: fields.map(field => ({ [field]: id }))
    }).select('title organizationName key status').lean();

    for (const record of records) {
      data.push({
        module: name,
        id: record._id,
        title: record.title ||
          record.organizationName ||
          record.key,
        status: record.status
      });
    }
  }

  return data;
}

module.exports = { definitions, getUsage };
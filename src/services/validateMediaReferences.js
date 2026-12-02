const Media = require('../models/Media');
const { definitions } = require('./mediaUsage');

async function validate(Model, payload, previous = {}) {
  const data = { ...previous, ...payload };

  for (const field of definitions[Model.modelName] || []) {
    if (!data[field]) continue;

    const ids = Array.isArray(data[field])
      ? data[field] : [data[field]];

    if (ids.length > 100) {
      throw new Error('INVALID_BODY');
    }

    for (const id of ids) {
      if (!/^[a-f0-9]{24}$/i.test(String(id))) {
        throw new Error('INVALID_BODY');
      }

      const record = await Media.findOne({
        _id: id,
        archived: false
      });

      if (!record) {
        throw new Error('INVALID_BODY');
      }

      const expected = [
        'documents', 'profileDocument'
      ].includes(field) ? 'DOCUMENT' : 'IMAGE';

      if (record.mediaType !== expected) {
        throw new Error('INVALID_BODY');
      }

      if (
        data.status === 'PUBLISHED' &&
        record.visibility !== 'PUBLIC'
      ) {
        throw new Error('INVALID_BODY');
      }
    }
  }
}

module.exports = validate;
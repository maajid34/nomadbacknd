
'use strict';

// NOMADS_PUBLICATIONS_CRUD_V2

const Publication = require('../models/Publication');
const Media = require('../models/Media');

const categories = require(
  '../models/publicationCategories'
);

const languages = [
  'English',
  'Somali',
  'Swahili',
  'Arabic',
  'Amharic',
  'French',
  'Other'
];

const allowedFields = new Set([
  'title',
  'slug',
  'category',
  'description',
  'overview',
  'author',
  'publishedDate',
  'language',
  'coverImage',
  'featured',
  'tags'
]);

function invalid(message) {

  const error = new Error(message);
  error.code = 'INVALID_PUBLICATION';

  throw error;
}

function validId(value) {

  return (
    typeof value === 'string' &&
    /^[a-f0-9]{24}$/i.test(value)
  );
}

function slugify(value) {

  return String(value || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180)
    .replace(/-+$/, '');
}

function escapeRegex(value) {

  const special = new Set([
    '.', '*', '+', '?', '^',
    '$', '{', '}', '(', ')',
    '|', '[', ']', '\\'
  ]);

  return Array.from(String(value))
    .map(character =>
      special.has(character)
        ? '\\' + character
        : character
    )
    .join('');
}

function cleanPayload(body, creating = false) {

  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body)
  ) {
    invalid('Invalid publication data');
  }

  const result = {};

  const limits = {
    title: 250,
    slug: 180,
    description: 2000,
    overview: 20000,
    author: 250
  };

  for (const key of Object.keys(body)) {

    if (!allowedFields.has(key)) {
      invalid('Unsupported publication field');
    }

    const value = body[key];

    if (
      Object.prototype.hasOwnProperty.call(
        limits, key
      )
    ) {

      if (
        typeof value !== 'string' ||
        value.length > limits[key]
      ) {
        invalid('Invalid ' + key);
      }

      result[key] = value.trim();

      continue;
    }

    if (key === 'category') {

      if (!categories.includes(value)) {
        invalid('Invalid publication category');
      }

      result.category = value;
    }

    if (key === 'language') {

      if (!languages.includes(value)) {
        invalid('Invalid publication language');
      }

      result.language = value;
    }

    if (key === 'publishedDate') {

      if (
        typeof value !== 'string' ||
        !value.trim()
      ) {
        invalid('Invalid publication date');
      }

      const date = new Date(value);

      if (!Number.isFinite(date.getTime())) {
        invalid('Invalid publication date');
      }

      result.publishedDate = date;
    }

    if (key === 'featured') {

      if (typeof value !== 'boolean') {
        invalid('Invalid featured value');
      }

      result.featured = value;
    }

    if (key === 'coverImage') {

      if (
        value !== null &&
        value !== '' &&
        !validId(value)
      ) {
        invalid('Invalid cover image ID');
      }

      result.coverImage = value || null;
    }

    if (key === 'tags') {

      if (
        !Array.isArray(value) ||
        value.length > 30 ||
        value.some(item =>
          typeof item !== 'string' ||
          item.length > 100
        )
      ) {
        invalid('Invalid publication tags');
      }

      result.tags = [
        ...new Set(
          value.map(item => item.trim())
            .filter(Boolean)
        )
      ];
    }
  }

  if (
    Object.hasOwn(result, 'title') &&
    !result.title
  ) {
    invalid('Publication title is required');
  }

  if (
    Object.hasOwn(result, 'description') &&
    !result.description
  ) {
    invalid('Publication description is required');
  }

  if (creating && !result.slug) {
    result.slug = slugify(result.title);
  }

  if (Object.hasOwn(result, 'slug')) {

    if (
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/
        .test(result.slug)
    ) {
      invalid('Invalid publication slug');
    }
  }

  if (creating) {

    for (const key of [
      'title',
      'slug',
      'category',
      'description',
      'publishedDate'
    ]) {

      if (!result[key]) {
        invalid(key + ' is required');
      }
    }
  }

  return result;
}

async function validateCoverImage(payload) {

  if (!payload.coverImage) return;

  const exists = await Media.exists({
    _id: payload.coverImage,
    mediaType: 'IMAGE',
    visibility: 'PUBLIC',
    archived: false,
    deletionState: {
      $nin: [
        'DELETION_PENDING',
        'DELETED'
      ]
    }
  });

  if (!exists) {
    invalid('Cover image unavailable or not approved');
  }
}

function fail(res, status, message) {

  return res.status(status).json({
    success: false,
    message
  });
}

function handleError(error, res, next) {

  if (error.code === 11000) {
    return fail(
      res, 409,
      'Publication slug already exists'
    );
  }

  if (error.code === 'INVALID_PUBLICATION') {
    return fail(res, 400, error.message);
  }

  if ([
    'ValidationError',
    'CastError',
    'StrictModeError'
  ].includes(error.name)) {

    return fail(
      res, 400,
      'Invalid publication data'
    );
  }

  next(error);
}

async function listAdmin(req, res, next) {

  try {

    const page = Math.min(
      10000,
      Math.max(
        1,
        parseInt(req.query.page, 10) || 1
      )
    );

    const limit = Math.min(
      100,
      Math.max(
        1,
        parseInt(req.query.limit, 10) || 20
      )
    );

    const filter = {};

    if ([
      'DRAFT',
      'PUBLISHED',
      'ARCHIVED'
    ].includes(req.query.status)) {

      filter.status = req.query.status;
    }

    if (categories.includes(req.query.category)) {
      filter.category = req.query.category;
    }

    if (typeof req.query.search === 'string') {

      const search = escapeRegex(
        req.query.search.trim().slice(0, 100)
      );

      if (search) {

        filter.$or = [
          {
            title: {
              $regex: search,
              $options: 'i'
            }
          },
          {
            description: {
              $regex: search,
              $options: 'i'
            }
          }
        ];
      }
    }

    const [data, total] = await Promise.all([

      Publication.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),

      Publication.countDocuments(filter)

    ]);

    res.json({
      success: true,
      data: data.map(item => item.toJSON()),
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });

  } catch (error) {
    handleError(error, res, next);
  }
}

async function getAdmin(req, res, next) {

  try {

    if (!validId(req.params.id)) {
      return fail(
        res, 400,
        'Invalid publication ID'
      );
    }

    const data = await Publication.findById(
      req.params.id
    );

    if (!data) {
      return fail(
        res, 404,
        'Publication not found'
      );
    }

    res.json({
      success: true,
      data: data.toJSON()
    });

  } catch (error) {
    handleError(error, res, next);
  }
}

async function create(req, res, next) {

  try {

    const payload = cleanPayload(req.body, true);

    await validateCoverImage(payload);

    const data = await Publication.create({
      ...payload,
      status: 'DRAFT',
      createdBy: req.user._id,
      updatedBy: req.user._id
    });

    res.status(201).json({
      success: true,
      message: 'Publication draft created',
      data: data.toJSON()
    });

  } catch (error) {
    handleError(error, res, next);
  }
}

async function update(req, res, next) {

  try {

    if (!validId(req.params.id)) {
      return fail(
        res, 400,
        'Invalid publication ID'
      );
    }

    const payload = cleanPayload(req.body);

    if (!Object.keys(payload).length) {
      return fail(
        res, 400,
        'No changes provided'
      );
    }

    await validateCoverImage(payload);

    const current = await Publication.findById(
      req.params.id
    );

    if (!current) {
      return fail(
        res, 404,
        'Publication not found'
      );
    }

    if (current.status !== 'DRAFT') {
      return fail(
        res, 409,
        'Only draft publications may be edited'
      );
    }

    const updated = await Publication.findOneAndUpdate(
      {
        _id: current._id,
        status: 'DRAFT',
        updatedAt: current.updatedAt
      },
      {
        $set: {
          ...payload,
          updatedBy: req.user._id
        }
      },
      {
        returnDocument: 'after',
        runValidators: true
      }
    );

    if (!updated) {
      return fail(
        res, 409,
        'Publication changed. Refresh and retry.'
      );
    }

    res.json({
      success: true,
      message: 'Publication draft updated',
      data: updated.toJSON()
    });

  } catch (error) {
    handleError(error, res, next);
  }
}

async function archive(req, res, next) {

  try {

    if (!validId(req.params.id)) {
      return fail(
        res, 400,
        'Invalid publication ID'
      );
    }

    const data = await Publication.findOneAndUpdate(
      {
        _id: req.params.id,
        status: 'DRAFT',
        'document.objectKey': null
      },
      {
        $set: {
          status: 'ARCHIVED',
          updatedBy: req.user._id
        }
      },
      {
        returnDocument: 'after',
        runValidators: true
      }
    );

    if (!data) {
      return fail(
        res, 409,
        'Only unpublished drafts may be archived'
      );
    }

    res.json({
      success: true,
      message: 'Publication archived',
      data: data.toJSON()
    });

  } catch (error) {
    handleError(error, res, next);
  }
}

module.exports = {
  listAdmin,
  getAdmin,
  create,
  update,
  archive,
  cleanPayload,
  slugify,
  escapeRegex
};

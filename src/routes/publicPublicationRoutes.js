
'use strict';

// NOMADS_PUBLIC_PUBLICATIONS_V1

const express = require('express');
const Publication = require('../models/Publication');
const categories = require('../models/publicationCategories');

const router = express.Router();

const publicFields = [
  '_id',
  'title',
  'slug',
  'category',
  'description',
  'overview',
  'author',
  'publishedDate',
  'language',
  'featured',
  'tags',
  'coverUploaded',
  'document.originalName',
  'document.mimeType',
  'document.size'
].join(' ');

function escapeRegex(value) {

  const special = new Set([
    '.', '*', '+', '?', '^',
    '$', '{', '}', '(', ')',
    '|', '[', ']', '\\'
  ]);

  return Array.from(value)
    .map(character =>
      special.has(character)
        ? '\\' + character
        : character
    )
    .join('');
}

function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  throw error;
}

function positiveInteger(value, fallback, max) {

  if (value === undefined) return fallback;

  if (
    typeof value !== 'string' ||
    !/^[1-9]\d*$/.test(value)
  ) {
    badRequest('Invalid pagination');
  }

  const number = Number(value);

  if (!Number.isSafeInteger(number) || number > max) {
    badRequest('Invalid pagination limit');
  }

  return number;
}

function buildFilter(query = {}) {

  // Public status cannot be overridden by query input.

  const filter = {
    status: 'PUBLISHED',
    'document.objectKey': {
      $type: 'string',
      $ne: ''
    }
  };

  if (query.category !== undefined && query.category !== '') {

    if (!categories.includes(query.category)) {
      badRequest('Invalid publication category');
    }

    filter.category = query.category;
  }

  if (query.year !== undefined && query.year !== '') {

    if (
      typeof query.year !== 'string' ||
      !/^\d{4}$/.test(query.year)
    ) {
      badRequest('Invalid publication year');
    }

    const year = Number(query.year);

    if (
      year < 1900 ||
      year > new Date().getUTCFullYear() + 1
    ) {
      badRequest('Invalid publication year');
    }

    filter.publishedDate = {
      $gte: new Date(query.year + '-01-01T00:00:00Z'),
      $lt: new Date(String(year + 1) + '-01-01T00:00:00Z')
    };
  }

  if (query.search !== undefined) {

    if (typeof query.search !== 'string') {
      badRequest('Invalid search');
    }

    const search = escapeRegex(
      query.search.trim().slice(0, 100)
    );

    if (search) {

      filter.$or = [
        { title: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
        { tags: { $regex: search, $options: 'i' } }
      ];
    }
  }

  if (query.featured !== undefined) {

    if (!['true', 'false'].includes(query.featured)) {
      badRequest('Invalid featured filter');
    }

    filter.featured = query.featured === 'true';
  }

  return filter;
}

function serialize(record, detail = false) {

  const data = {
    id: String(record._id),
    title: record.title,
    slug: record.slug,
    category: record.category,
    description: record.description,
    author: record.author,
    publishedDate: record.publishedDate,
    language: record.language,
    coverUploaded: Boolean(record.coverUploaded),
    featured: Boolean(record.featured),
    tags: Array.isArray(record.tags) ? record.tags : [],
    document: {
      originalName: record.document?.originalName,
      mimeType: record.document?.mimeType,
      size: record.document?.size
    }
  };

  if (detail) {
    data.overview = record.overview || '';
  }

  return data;
}

function handleError(error, res, next) {

  if (error.status === 400) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }

  next(error);
}

router.get('/public/publications', async (req, res, next) => {

  try {

    const filter = buildFilter(req.query);

    const page = positiveInteger(req.query.page, 1, 1000);
    const limit = positiveInteger(req.query.limit, 12, 50);

    const [records, total] = await Promise.all([

      Publication.find(filter)
        .select(publicFields)
        .sort({
          featured: -1,
          publishedDate: -1,
          _id: -1
        })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),

      Publication.countDocuments(filter)
    ]);

    res.set('Cache-Control', 'no-store');

    res.json({
      success: true,
      data: records.map(record => serialize(record)),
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
});

router.get('/public/publications/:slug', async (req, res, next) => {

  try {

    const slug = req.params.slug;

    if (
      typeof slug !== 'string' ||
      slug.length > 180 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
    ) {
      badRequest('Invalid publication reference');
    }

    const record = await Publication.findOne({
      ...buildFilter(),
      slug
    })
      .select(publicFields)
      .lean();

    res.set('Cache-Control', 'no-store');

    if (!record) {

      return res.status(404).json({
        success: false,
        message: 'Publication not found'
      });
    }

    res.json({
      success: true,
      data: serialize(record, true)
    });

  } catch (error) {
    handleError(error, res, next);
  }
});

// Export pure helpers for offline security tests.

router.buildFilter = buildFilter;
router.serializePublication = serialize;

module.exports = router;

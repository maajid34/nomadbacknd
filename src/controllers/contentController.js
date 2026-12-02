const validateMediaReferences = require('../services/validateMediaReferences');

function slugify(value) {
  return String(value || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180)
    .replace(/-+$/g, '');
}

function validId(value) {
  return /^[a-f0-9]{24}$/i.test(value || '');
}

function controller(Model, options = {}) {
  const {
    singleton = false,
    slugEnabled = true
  } = options;

  const excluded = new Set([
    '_id',
    '__v',
    'key',
    'createdBy',
    'updatedBy',
    'createdAt',
    'updatedAt'
  ]);

  const allowed = new Set(
    Object.keys(Model.schema.paths)
      .map(key => key.split('.')[0])
      .filter(key => !excluded.has(key))
  );

  function cleanBody(body, creating = false) {
    if (!body ||
        typeof body !== 'object' ||
        Array.isArray(body)) {
      throw new Error('INVALID_BODY');
    }

    const result = {};

    for (const key of Object.keys(body)) {
      if (!allowed.has(key)) {
        throw new Error('INVALID_BODY');
      }

      result[key] = body[key];
    }

    if (
      creating &&
      slugEnabled &&
      typeof result.title === 'string' &&
      !result.slug
    ) {
      result.slug = slugify(result.title);
    }

    return result;
  }

  function fail(error, res, next) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A record with this slug or key already exists'
      });
    }

    if (
      error.message === 'INVALID_BODY' ||
      ['ValidationError', 'CastError', 'StrictModeError']
        .includes(error.name)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Invalid content data'
      });
    }

    next(error);
  }

  function publicQuery() {
    return {
      status: 'PUBLISHED',
      ...(singleton ? { key: 'main' } : {})
    };
  }

  async function validateReferences(payload) {
    if (
      Model.modelName === 'Project' &&
      payload.program
    ) {
      if (!validId(String(payload.program))) {
        throw new Error('INVALID_BODY');
      }

      const Program = require('../models/Program');

      if (!(await Program.exists({
        _id: payload.program
      }))) {
        throw new Error('INVALID_BODY');
      }
    }
  }

  async function listPublic(req, res, next) {
    try {
      const projection = '-createdBy -updatedBy -__v';

      const data = singleton
        ? await Model.findOne(publicQuery())
            .select(projection)
        : await Model.find(publicQuery())
            .select(projection)
            .sort({ order: 1, createdAt: -1 })
            .limit(500);

      res.json({
        success: true,
        data
      });
    } catch (error) {
      fail(error, res, next);
    }
  }

  async function getPublic(req, res, next) {
    try {
      const data = await Model.findOne({
        ...publicQuery(),
        slug: req.params.slug
      }).select('-createdBy -updatedBy -__v');

      if (!data) {
        return res.status(404).json({
          success: false,
          message: 'Content not found'
        });
      }

      res.json({
        success: true,
        data
      });
    } catch (error) {
      fail(error, res, next);
    }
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

      if (
        ['DRAFT', 'PUBLISHED']
          .includes(req.query.status)
      ) {
        filter.status = req.query.status;
      }

      if (typeof req.query.search === 'string') {
        const search = req.query.search
          .slice(0, 100)
          .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

        const fields = [
          'title',
          'organizationName',
          'description'
        ].filter(field => allowed.has(field));

        if (search && fields.length) {
          filter.$or = fields.map(field => ({
            [field]: {
              $regex: search,
              $options: 'i'
            }
          }));
        }
      }

      if (singleton) {
        const data = await Model.findOne({
          key: 'main'
        });

        return res.json({
          success: true,
          data
        });
      }

      const [data, total] = await Promise.all([
        Model.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit),

        Model.countDocuments(filter)
      ]);

      res.json({
        success: true,
        data,
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit)
        }
      });
    } catch (error) {
      fail(error, res, next);
    }
  }

  async function getAdmin(req, res, next) {
    try {
      if (!validId(req.params.id)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid record ID'
        });
      }

      const data = await Model.findById(
        req.params.id
      );

      if (!data) {
        return res.status(404).json({
          success: false,
          message: 'Record not found'
        });
      }

      res.json({
        success: true,
        data
      });
    } catch (error) {
      fail(error, res, next);
    }
  }

  async function create(req, res, next) {
    try {
      const payload = cleanBody(req.body, true);

      await validateMediaReferences(Model, payload);

      await validateReferences(payload);

      const data = await Model.create({
        ...payload,
        createdBy: req.user._id,
        updatedBy: req.user._id
      });

      res.status(201).json({
        success: true,
        data
      });
    } catch (error) {
      fail(error, res, next);
    }
  }

  async function update(req, res, next) {
    try {
      if (!singleton && !validId(req.params.id)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid record ID'
        });
      }

      const payload = cleanBody(req.body);

      const previous = await Model.findOne(
        singleton
          ? { key: 'main' }
          : { _id: req.params.id }
      ).lean();

      await validateMediaReferences(
        Model,
        payload,
        previous || {}
      );

      await validateReferences(payload);

      payload.updatedBy = req.user._id;

      const filter = singleton
        ? { key: 'main' }
        : { _id: req.params.id };

      const updateData = {
        $set: payload
      };

      if (singleton) {
        updateData.$setOnInsert = {
          key: 'main',
          createdBy: req.user._id
        };
      }

      const data = await Model.findOneAndUpdate(
        filter,
        updateData,
        {
          returnDocument: 'after',
          runValidators: true,
          upsert: singleton,
          setDefaultsOnInsert: true
        }
      );

      if (!data) {
        return res.status(404).json({
          success: false,
          message: 'Record not found'
        });
      }

      res.json({
        success: true,
        data
      });
    } catch (error) {
      fail(error, res, next);
    }
  }

  async function remove(req, res, next) {
    try {
      if (!validId(req.params.id)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid record ID'
        });
      }

      if (Model.modelName === 'Program') {
        const Project = require('../models/Project');

        if (await Project.exists({
          program: req.params.id
        })) {
          return res.status(409).json({
            success: false,
            message: 'Program is linked to existing projects'
          });
        }
      }

      const data = await Model.findByIdAndDelete(
        req.params.id
      );

      if (!data) {
        return res.status(404).json({
          success: false,
          message: 'Record not found'
        });
      }

      res.json({
        success: true,
        message: 'Record deleted'
      });
    } catch (error) {
      fail(error, res, next);
    }
  }

  return {
    listPublic,
    getPublic,
    listAdmin,
    getAdmin,
    create,
    update,
    remove
  };
}

module.exports = controller;
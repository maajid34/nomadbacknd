const express = require('express');
const mongoose = require('mongoose');
const helmet = require('helmet');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');
const authRoutes = require('./routes/authRoutes');

const app = express();

app.set('trust proxy', 'loopback');

app.disable('x-powered-by');
app.use(helmet());

const allowedOrigins = (process.env.CLIENT_URLS || '')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    callback(null, !origin || allowedOrigins.includes(origin));
  }
}));

app.use(express.json({ limit: '1mb' }));

const isLocalDevelopment =
  process.env.NODE_ENV === 'development';

app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000,

  limit: isLocalDevelopment ? 5000 : 200,

  standardHeaders: true,
  legacyHeaders: false,

  skip: req => req.path === '/health',

  message: {
    success: false,
    message: 'Too many requests. Please try again later.'
  }
}));

app.get('/api/health', (req, res) => {
  const connected = mongoose.connection.readyState === 1;

  res.status(connected ? 200 : 503).json({
    success: connected,
    system: 'NOMADS API',
    database: connected ? 'connected' : 'disconnected'
  });
});

app.use('/api/auth', authRoutes);
function retiredStaticContent(req, res, next) {
  const path = req.path.toLowerCase();

  if (/^\/api\/(?:public|admin)\/(?:home|about|settings)(?:\/|$)/.test(path)) {
    return res.status(404).json({
      success: false,
      message: 'This content is managed as a static website page.'
    });
  }

  next();
}

app.use(retiredStaticContent);

app.use(require('./middleware/activityLogger'));

app.use('/api/admin', require('./middleware/adminAccess'));

app.use('/api', require('./routes/socialMediaRoutes'));

app.use('/api', require('./routes/userRoutes'));
app.use('/api', require('./routes/dashboardRoutes'));
app.use('/api', require('./routes/mediaRoutes'));
app.use('/api', require('./routes/messageRoutes'));
app.use('/api', require('./routes/activityRoutes'));
app.use('/api', require('./routes/publicationDocumentRoutes'));
app.use('/api/admin/publications/:id/cover', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skip: req => req.method !== 'POST'
}));
app.use('/api', require('./routes/publicationCoverRoutes'));
app.use('/api', require('./routes/publicPublicationRoutes'));
app.use('/api', require('./routes/contentRoutes'));

// NOMADS_PUBLICATIONS_INTEGRATION_V1

app.use(
  '/api/admin/publications/:id/document',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      message: 'Too many document upload requests'
    }
  })
);

app.use('/api', require('./routes/publicationRoutes'));
app.use('/api', require('./routes/publicationUploadRoutes'));
app.use('/api', require('./routes/publicationPublishingRoutes'));
app.use('/api', require('./routes/publicationRecoveryRoutes'));

// END NOMADS_PUBLICATIONS_INTEGRATION_V1


app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found'
  });
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  const status = error.status === 400 ? 400 :
    error.status === 413 ? 413 : 500;

  res.status(status).json({
    success: false,
    message: status === 400 ? 'Invalid request' :
      status === 413 ? 'Request too large' : 'Internal server error'
  });
});

module.exports = app;
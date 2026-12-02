const ActivityLog = require('../models/ActivityLog');

module.exports = function (req, res, next) {
  const resource = req.originalUrl.split('?')[0];

  if (
    resource.startsWith('/api/admin/') &&
    ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)
  ) {
    res.once('finish', () => {
      if (req.user && res.statusCode >= 200 && res.statusCode < 300) {
        ActivityLog.create({
          user: req.user._id,
          action: req.method,
          resource: resource.slice(0, 500),
          statusCode: res.statusCode
        }).catch(() => {
          console.error('[WARN] Activity log write failed');
        });
      }
    });
  }

  next();
};
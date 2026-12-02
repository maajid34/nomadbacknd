const { protect } = require('./auth');

module.exports = [
  protect,

  (req, res, next) => {
    if (
      req.user.role === 'VIEWER' &&
      !(req.method === 'GET' &&
        req.path.replace(/\/$/, '') === '/dashboard')
    ) {
      return res.status(403).json({
        success: false,
        message: 'Viewer access is limited to the dashboard'
      });
    }

    next();
  }
];
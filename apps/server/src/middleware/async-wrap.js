/**
 * Wraps async Express route handlers so thrown errors reach the centralized error middleware.
 */
function asyncWrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

module.exports = { asyncWrap };

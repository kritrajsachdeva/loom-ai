const { logger } = require("../utils/logger");

function errorHandler(err, req, res, _next) {
  logger.error("Request error:", err?.message || err);

  const statusCode = err.statusCode || 500;
  // Never expose raw internal stack traces to users
  const message =
    statusCode >= 500
      ? "Something went wrong on our end. Please try again in a moment."
      : err.message || "Invalid request.";

  res.status(statusCode).json({
    success: false,
    error: message,
  });
}

module.exports = { errorHandler };

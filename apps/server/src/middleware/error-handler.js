const { logger } = require("../utils/logger");
const { redact } = require("../utils/redact");

function errorHandler(err, req, res, _next) {
  const safeErrMessage = redact(err?.message || String(err || ""));
  logger.error("Request error:", safeErrMessage);

  const statusCode = err.statusCode || 500;
  // Never expose raw internal stack traces to users
  const message =
    statusCode >= 500
      ? "Something went wrong on our end. Please try again in a moment."
      : safeErrMessage || "Invalid request.";

  res.status(statusCode).json({
    success: false,
    error: message,
  });
}

module.exports = { errorHandler };

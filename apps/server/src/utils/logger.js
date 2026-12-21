/**
 * @file logger.js
 * @description Centralized logging utility for the backend server.
 * Provides standardized methods for logging info, debug, warn, and error messages.
 */

const { redact } = require("./redact");

/**
 * Log informational messages.
 * @param {string} message
 * @param {Object} [meta]
 */
function info(message, meta) {
  console.log(`[INFO] ${redact(message)}`, meta ? redact(meta) : "");
}

/**
 * Log debug level messages.
 * @param {string} message
 * @param {Object} [meta]
 */
function debug(message, meta) {
  console.log(`[DEBUG] ${redact(message)}`, meta ? redact(meta) : "");
}

/**
 * Log warning messages.
 * @param {string} message
 * @param {Object} [meta]
 */
function warn(message, meta) {
  console.warn(`[WARN] ${redact(message)}`, meta ? redact(meta) : "");
}

/**
 * Log error messages.
 * @param {string} message
 * @param {Error|Object} [errorDetails]
 */
function error(message, errorDetails) {
  console.error(
    `[ERROR] ${redact(message)}`,
    errorDetails ? redact(errorDetails) : "",
  );
}

const logger = {
  info,
  debug,
  warn,
  error,
};

module.exports = {
  logger,
};

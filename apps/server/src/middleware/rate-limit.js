const rateLimit = require("express-rate-limit");

const chatIpLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error:
      "Too many requests from this IP. Please wait a moment before trying again.",
  },
});

const chatSessionLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.header("X-Session-Id") || req.ip,
  message: {
    success: false,
    error:
      "You are sending messages too quickly. Please wait a moment before trying again.",
  },
});

module.exports = {
  chatIpLimiter,
  chatSessionLimiter,
};

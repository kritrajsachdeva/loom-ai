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

const chatUserLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.userId || req.ip,
  message: {
    success: false,
    error:
      "You are sending messages too quickly. Please wait a moment before trying again.",
  },
});

const filesIpLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error:
      "Too many file requests from this IP. Please wait a moment before trying again.",
  },
});

const filesUserLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.userId || req.ip,
  message: {
    success: false,
    error:
      "You are uploading or generating files too quickly. Please wait a moment before trying again.",
  },
});

const keysIpLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: "Too many key requests from this IP. Please wait a moment.",
  },
});

const keysUserLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.userId || req.ip,
  message: {
    success: false,
    error:
      "Too many key updates/tests. Please wait a minute before trying again.",
  },
});

module.exports = {
  chatIpLimiter,
  chatUserLimiter,
  filesIpLimiter,
  filesUserLimiter,
  keysIpLimiter,
  keysUserLimiter,
};

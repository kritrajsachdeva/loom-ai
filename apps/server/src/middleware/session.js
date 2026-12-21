const { z } = require("zod");

const sessionIdSchema = z.string().trim().min(8).max(128);

/**
 * Reads X-Session-Id from request headers and attaches req.sessionId.
 */
function requireSession(req, res, next) {
  const raw = req.header("X-Session-Id");
  const parsed = sessionIdSchema.safeParse(raw);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: "Missing or invalid X-Session-Id header.",
    });
  }
  req.sessionId = parsed.data;
  next();
}

module.exports = { requireSession };

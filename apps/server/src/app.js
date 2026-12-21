const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { validateEnv } = require("./config/env");
const { initDatabase } = require("./db/db");
const { limiter } = require("./providers/limiter");
const { logger } = require("./utils/logger");
const { errorHandler } = require("./middleware/error-handler");

const healthRoutes = require("./routes/health.routes");
const chatRoutes = require("./routes/chat.routes");
const conversationsRoutes = require("./routes/conversations.routes");
const runsRoutes = require("./routes/runs.routes");
const feedbackRoutes = require("./routes/feedback.routes");
const filesRoutes = require("./routes/files.routes");
const meRoutes = require("./routes/me.routes");

function createApp({ dbPath, databaseUrl } = {}) {
  const env = validateEnv();
  const dbReady = initDatabase(databaseUrl ?? dbPath);
  const ready = dbReady.then(() => limiter.ensureHydrated());

  const app = express();
  app.ready = ready;
  const isProd = process.env.NODE_ENV === "production";
  app.use(
    helmet({
      hsts: isProd,
      contentSecurityPolicy: isProd ? undefined : false,
    }),
  );
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(",").map((s) => s.trim()),
      credentials: false,
    }),
  );
  app.use(express.json({ limit: "16mb" }));

  app.use("/api/health", healthRoutes);
  app.use("/api/me", meRoutes);
  app.use("/api/chat", chatRoutes);
  app.use("/api/conversations", conversationsRoutes);
  app.use("/api/runs", runsRoutes);
  app.use("/api/feedback", feedbackRoutes);
  app.use("/api/files", filesRoutes);

  app.use((req, res) => {
    res.status(404).json({ success: false, error: "Endpoint not found." });
  });

  app.use(errorHandler);
  return app;
}

if (require.main === module) {
  const env = validateEnv();
  const app = createApp();
  app.ready
    .then(() => {
      app.listen(env.PORT, () => {
        logger.info(`Loom AI v2 server listening on port ${env.PORT}`);
      });
    })
    .catch((err) => {
      logger.error("Server failed to initialize:", err.message);
      process.exit(1);
    });
}

module.exports = { createApp };

const { createRemoteJWKSet, jwtVerify } = require("jose");
const { validateEnv } = require("../config/env");
const { ensureProfile } = require("../services/profile.service");

const FIREBASE_JWKS_URL = new URL(
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
);

let defaultJwks = null;
let customVerifier = null;

function getDefaultJwks() {
  if (!defaultJwks) {
    defaultJwks = createRemoteJWKSet(FIREBASE_JWKS_URL);
  }
  return defaultJwks;
}

/**
 * Allows unit tests to inject a local JWK set or verifier without hitting Google's network.
 */
function setTokenVerifier(fn) {
  customVerifier = fn || null;
}

async function verifyFirebaseIdToken(token, { projectId, jwks } = {}) {
  const pid = projectId || validateEnv().FIREBASE_PROJECT_ID;
  if (!pid) {
    const err = new Error("Auth is not configured on the server.");
    err.statusCode = 500;
    throw err;
  }

  const keySet = jwks || getDefaultJwks();
  const { payload } = await jwtVerify(token, keySet, {
    issuer: `https://securetoken.google.com/${pid}`,
    audience: pid,
  });

  if (!payload?.sub || typeof payload.sub !== "string") {
    throw new Error("Token missing subject.");
  }

  if (payload.email && payload.email_verified === false) {
    const err = new Error(
      "Please verify your email address before using Loom AI.",
    );
    err.statusCode = 403;
    throw err;
  }

  return {
    userId: payload.sub,
    email: typeof payload.email === "string" ? payload.email : null,
    name: typeof payload.name === "string" ? payload.name : null,
  };
}

/**
 * Verifies Authorization: Bearer <token> on protected /api/* routes.
 * Never trusts client-supplied user ids in bodies, queries, or custom headers.
 */
async function requireAuth(req, res, next) {
  try {
    const authHeader = req.header("Authorization") || "";
    const match = authHeader.match(/^Bearer\s+(\S+)$/i);
    if (!match) {
      return res.status(401).json({
        success: false,
        error: "Authentication required. Please sign in.",
      });
    }

    const token = match[1];
    const identity = customVerifier
      ? await customVerifier(token)
      : await verifyFirebaseIdToken(token);

    if (!identity?.userId) {
      return res.status(401).json({
        success: false,
        error: "Invalid authentication token.",
      });
    }

    await ensureProfile(identity.userId, identity.name || null);
    req.userId = identity.userId;
    req.user = identity;
    next();
  } catch (err) {
    const status = err.statusCode === 403 || err.statusCode === 500 ? err.statusCode : 401;
    const message =
      status === 403
        ? err.message
        : status === 500
          ? "Authentication configuration error on the server."
          : "Invalid or expired session. Please sign in again.";
    return res.status(status).json({
      success: false,
      error: message,
    });
  }
}

module.exports = {
  requireAuth,
  verifyFirebaseIdToken,
  setTokenVerifier,
};

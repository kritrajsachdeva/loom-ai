# Milestone A0 Design Note — Accounts & Bring-Your-Own-Keys (BYOK)

*(Updated for owner-approved stack: **Firebase Auth + Neon Postgres**, verified Neon Auth comparison, and complete runtime/storage inventory.)*

## 1. Approved Architecture (`ACCOUNTS.md §2`)

1. **Auth — Firebase Auth (Email + Password + Google Sign-In):**
   - Verified statelessly on Express via `jose` against Google's public JWKS keys (`https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com`), requiring only `FIREBASE_PROJECT_ID` (no server secret needed for verification).
   - *Neon Auth comparison:* Neon Auth (Managed Better Auth, 60k MAU) offers single-vendor Postgres+Auth, **but** its built-in shared SMTP (`auth@mail.myneon.app`) is strictly rate-limited and only supports OTPs—production email verification links require a verified custom SMTP domain (e.g., Resend). Firebase Auth sends verification and password-reset emails for free out of the box with zero custom SMTP setup and supports mobile Capacitor Google Sign-In cleanly.
2. **Database — Neon Postgres (`pg` + versioned SQL migrations):**
   - Unit/integration tests run strictly against an **in-memory Postgres engine (`@electric-sql/pglite`)** — never against Neon.
3. **Key Storage — Encrypted on Server (`AES-256-GCM`):**
   - Encrypted with `KEYS_MASTER_SECRET` (32-byte base64), random 12-byte IV, `AAD = user_id:provider`, and `key_version` rotation support; decrypted only in memory per request.
4. **Minimum Keys to Chat — `1` required, `2+` recommended.**

---

## 2. Verified Free-Tier Provider Limits

| Provider & Role | Verified Free-Tier Limits | Notes |
|---|---|---|
| **Neon Postgres** | **1 GB** storage/project (20 GB account max), **100 CU-hrs/month** (autoscaling up to 2 CU), **5 GB** egress/project, **100** projects, **10** branches | Scales to zero after **5 min** idle and auto-wakes on query (no 7-day manual pause). |
| **Firebase Auth (Spark)** | **50,000 MAUs/month** (Email/Password + Google Sign-In), **3,000 DAU** hard cap on Spark | Sends verification & reset emails free out of the box; no credit card required; phone/SMS auth excluded. |
| **Neon Auth** *(evaluated)* | **60,000 MAUs/project** bundled | Default shared SMTP is rate-limited OTP-only; verification links require a verified custom SMTP domain. |

---

## 3. Complete Dependency & Storage Inventory

| Category | Current Files Depending on It |
|---|---|
| **Provider keys & direct `fetch` calls** | **Via `callModel`:** `planner.js`, `merger.js`, `specialist.js`, `run-pipeline.js` (`runVisionPath`). **Direct `fetch` outside `callModel`:** `routes/health.routes.js` (OpenRouter `/api/v1/key`), `scripts/check-models.js` (dev-only), `providers/openai-compatible.js`, `providers/gemini.js`. **Zero provider calls:** `files.routes.js`, `pdf-builder.js`. **Key lookup & config:** `config/env.js`, `providers/registry.js`, `providers/call-model.js`, `config/models.config.json`, `.env.example`, `render.yaml`. |
| **Uploaded & generated file storage (no local disk)** | `files.routes.js` uses `multer.memoryStorage()` (RAM only); `pdf-builder.js` builds PDFs in-memory as `Buffer`; both persist payloads as extracted text or base64 `dataUrl` inside `messages.attachments_json` in the DB. Zero runtime files touch `uploads/` or local disk (`export-logs.service.js` writes JSONL only when running the developer CLI `npm run export:logs`). |
| **Global limiter singleton** | `providers/limiter.js`, `providers/call-model.js`, `orchestrator/run-pipeline.js`, `orchestrator/dispatcher.js`, `routes/health.routes.js`. |
| **Session IDs (`X-Session-Id`)** | `middleware/session.js`, `middleware/rate-limit.js`, `routes/{chat,conversations,runs,feedback,files}.routes.js`, `orchestrator/run-pipeline.js`, `services/{conversations,runs,feedback}.service.js`, `scripts/smoke.js`; Web: `lib/session.js`, `lib/apiClient.js`, `hooks/useChatStream.js`. |
| **SQLite (`better-sqlite3`)** | `db/{db.js,schema.sql}`, `app.js`, `config/env.js`, `services/{conversations,runs,feedback,export-logs}.service.js`, `providers/limiter.js`, `scripts/export-logs.js`, `apps/server/package.json`, `test/{call-model,files,routes,run-pipeline}.test.js`. |

---

## 4. Implementation Order (`A1a → A2`, stopping after A2 for owner setup)

1. **A1a:** Port SQLite → Postgres (`pg`, `@electric-sql/pglite` in tests, versioned `db/migrations/001_initial.sql`), keep anonymous `session_id`, verify all 47 unit tests pass.
2. **A1b:** Add `002_accounts.sql` (`profiles`, `conversations.user_id`, `provider_quotas.user_id`), Firebase Bearer token verification via `jose` against Google public JWKS, `GET/PATCH /api/me`, per-user scoping on all routes/services/rate-limiters, and isolation tests.
3. **A2:** Add `003_provider_keys.sql`, AES-256-GCM vault (`KEYS_MASTER_SECRET`, `key_version`, `AAD = user_id:provider`), `PUT/POST test/DELETE /api/me/keys/:provider`, central `redact()`, and crypto + zero-leakage tests. Stop and report.

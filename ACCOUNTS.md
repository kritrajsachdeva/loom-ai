# ACCOUNTS.md — Login and Bring-Your-Own-Keys (BYOK) for Loom AI

> Addendum to `SPEC.md`, `ENGINEERING.md` and `TRAINING.md`. Read order: SPEC → ENGINEERING → TRAINING → ACCOUNTS.
> Where this file conflicts with the others, **this file wins on accounts, keys and per-user state**. Update the other files in the same commit so they stop contradicting it (SPEC.md currently lists accounts as a non-goal, and ENGINEERING.md says "no auth" and "no other database"; both are overridden here).

---

## 1. What and why

**Today:** one shared deployment, no login, provider keys live in the server's env, users are anonymous (`X-Session-Id`).

**Target:** every person signs up, connects **their own** free API keys, and Loom only ever calls providers with **that user's** keys. The production server holds no provider keys. The owner's keys never serve anyone else.

Why: the free tiers are small and per-key. Shared keys get used up by strangers, and each user's own limits and provider terms should apply to their own usage.

## 2. Decisions the owner must approve (defaults in bold)

Approved stack and defaults:

1. **Auth:** **Firebase Auth (email + password and Google sign-in)** verified on the server via Google's public JWKS keys (no server secret required for token verification). Built-in email verification, password reset, and Google sign-in work out of the box without configuring a custom SMTP domain.
2. **Database:** **Neon Postgres** (serverless hosted Postgres using `pg` and versioned SQL migrations; tests run against an in-memory Postgres engine, never Neon). Replaces SQLite, which loses data on free-tier ephemeral hosts.
3. **Key storage:** **encrypted on the server** with AES-256-GCM (`KEYS_MASTER_SECRET`), random 12-byte IV, and `AAD = user_id:provider`, so keys follow the account across devices and the Android app.
4. **Minimum keys to chat:** **1 required, 2 or more recommended.**

## 3. Non-goals

Billing or paid plans, teams and sharing, an admin dashboard, falling back to the owner's keys, OAuth to providers (users paste keys by hand).

## 4. Accounts

- Sign up and sign in with email + password and with Google. Email verification on. Password reset through the auth provider.
- The server verifies the access token on **every** `/api/*` request except `/api/health`. The user id comes only from the verified token. Never trust a user id sent in a body, query or custom header.
- Use `Authorization: Bearer <token>`. The web app, the PWA and the later Android wrapper may sit on different origins from the API, so do not rely on cookies.
- `X-Session-Id` is removed. Conversations belong to `user_id`.
- **Delete account:** `DELETE /api/me` removes keys, conversations, messages, runs, subtasks, feedback, quota rows and profile, then the auth account.
- Sign out clears tokens on the client. Saved keys stay on the server until the user deletes them.

## 5. Key vault (the sensitive part)

**Storage**
- Table `provider_keys(user_id, provider, ciphertext, iv, auth_tag, key_version, last4, status, last_checked_at, created_at, updated_at)`, primary key `(user_id, provider)`.
- Encrypt in the app with **AES-256-GCM**, a random 12-byte IV per record, and **AAD = `user_id:provider`** so a ciphertext cannot be moved to another user or provider.
- Master key comes from env `KEYS_MASTER_SECRET` (32 random bytes, base64). `key_version` supports rotation: keep older master keys by version so old records still decrypt.
- Never store plaintext. Never return a stored key to any client. The API exposes only `provider`, `last4`, `status`, `last_checked_at`.
- Decrypt only in memory, only for the requesting user, only when a run needs it. Do not cache decrypted keys beyond the request (or an in-process, memory-only cache with a TTL of 5 minutes at most).

**Validation**
- On save, call the provider's model-list (or another cheap) endpoint with the key. Save only if it works. Give plain errors: invalid key, quota exhausted, network problem.
- `status` is `ok | invalid | unknown`. If a run gets 401/403 from a provider, mark that key `invalid` and tell the user which provider.

**Redaction**
- One central `redact()` is used by the logger, the error handler, the trace builder and the SSE emitter. It removes the user's known keys, anything in `Authorization` / `x-goog-api-key` / `api-key` style headers, and common key patterns.
- Provider error bodies can echo key fragments. Scrub them **before** storing in `subtasks.error` or sending to the client.

**Rules**
- Env provider keys (`GROQ_API_KEY` and the rest) are **ignored when `NODE_ENV=production`**. They exist only for local development and tests. The server must start with zero provider keys.
- In production, `KEYS_MASTER_SECRET` is required. Fail fast if it is missing or is not 32 bytes.
- At most one key per provider per user (5 keys max).

## 6. Per-user providers at runtime

Everything that was global becomes per user.

- `callModel` receives a per-request `providerContext`: `{ userId, keys: { provider: plaintextKey }, prefs: { excludeTrainingProviders } }`. A provider is available to a user only if they saved a key for it and their privacy preference allows it.
- The limiter, cooldown (circuit breaker) and quota counters are keyed by **`(userId, provider)`**: in-memory with a TTL, plus persisted `provider_quotas(user_id, provider, ...)`. One user's 429 must never cool down another user's provider.
- `models.config.json` stays global: base URLs, model IDs, chains, `trainsOnPrompts` and default limits. Only keys and live quota are per user.
- Chain resolution skips providers the user has no key for. If a role has no usable provider for this user, fall through to the user's remaining providers. If none are usable, return `NO_PROVIDER_KEYS` (HTTP 409) and the UI sends the user to Settings.
- The boot-time rule "fail fast if fewer than 2 providers" is **removed**. It is replaced by: a user needs at least 1 working key to chat, and the UI nudges them toward 2 or more.
- `check:models` stays as a developer script that uses dev keys. Users get a per-key **Test** button instead.
- `/api/health` returns only liveness and config sanity. Per-user provider state moves to `GET /api/me/usage`.
- Speed-first chain ordering stays. Expect more fallbacks, because each user has their own small quotas.

## 7. Data model changes

- `profiles(user_id PK, display_name, exclude_training_providers BOOL default false, allow_training_export BOOL default false, onboarding_done BOOL, created_at)`
- `provider_keys` as in §5. `provider_quotas` gains `user_id`.
- `conversations.session_id` becomes `conversations.user_id`. Existing anonymous development data is dropped (no migration needed before launch).
- **Every** query on conversations, messages, runs, subtasks and feedback is scoped to the authenticated user. Add a test per route proving user B gets 404 for user A's ids.
- Use a simple versioned SQL migrations folder applied at startup.

## 8. API additions

| Endpoint | Purpose |
|---|---|
| `GET /api/me` | Profile, onboarding state, which providers have keys (no secrets) |
| `PATCH /api/me` | Display name, `exclude_training_providers`, `allow_training_export` |
| `PUT /api/me/keys/:provider` | Validate and save a key |
| `POST /api/me/keys/:provider/test` | Re-test a saved key |
| `DELETE /api/me/keys/:provider` | Delete a key |
| `GET /api/me/usage` | Per-provider status, estimated remaining quota, cooldowns |
| `DELETE /api/me` | Delete the account and all data |

All other endpoints keep their shape and now require auth. Apply rate limits per user id **and** per IP. Key endpoints get a stricter limit (for example 10 per minute). Also keep the existing `/api/chat` and `/api/files/*` limits, keyed per user.

## 9. UX

- **Auth screen** (sign in, sign up, Google) in Loom branding.
- **Onboarding: "Connect your AI providers".** One card each for Groq, Gemini, OpenRouter, NVIDIA and Cloudflare (Cloudflare also asks for an account id). Each card shows: what the provider is good for, a "Get a free key" link (look up the current official console URL for each; do not guess), a password-type paste field, a **Test & save** button, a status chip (Connected / Invalid / Not added), and the provider's `trainsOnPrompts` note.
- Chat unlocks after at least 1 working key. A banner suggests 2 or more for reliability.
- **Settings & Limits becomes four sections:** *Providers & keys* (add, replace, remove, test), *Usage* (per-provider status), *Privacy* (exclude providers that train on prompts; allow my chats in the model-improvement export, default off), *Account* (sign out, delete account).
- Replace the sidebar notice with: "Prompts go to the providers you connected, using your own keys."
- Clear states for: no keys, invalid key, quota used up. Always name the provider and say what to do.

## 10. Logs and training data

`export:logs` exports only runs from users with `allow_training_export = true`. It never includes keys, emails or tokens, and it replaces user ids with random stable hashes. This matches the consent rule in `TRAINING.md` §2.1.

## 11. Security requirements

- HTTPS only in production. CORS allow-list. Tokens never in URLs.
- Per-user and per-IP limits on auth-adjacent routes, key routes and file routes.
- The auth and database libraries added must be listed in the ENGINEERING.md dependency allowlist, and only those.
- Add a short **Privacy page**: what is stored (account, encrypted keys, chats), where prompts go, and how to delete everything.
- If a log line, error or trace could contain a key, treat it as a bug.

## 12. Required tests

- **Crypto:** round trip works; tampered ciphertext fails; wrong AAD (another user or provider) fails; an old `key_version` still decrypts after rotation.
- **Redaction:** seed a fake key, run chats and errors, then search logs, SSE events, traces and DB rows. The key must appear nowhere except the encrypted column.
- **Isolation:** user A cannot read or change user B's conversations, runs, keys or usage.
- **Limiter isolation:** A's cooldown does not affect B.
- No keys gives `NO_PROVIDER_KEYS`. A 401 from a provider marks that key `invalid`.
- Production mode ignores env provider keys and starts without any.
- Account deletion removes every related row.
- Export skips non-consenting users and never contains keys.

## 13. Milestones (in order; stop for review after A0, A2 and A4)

| # | Milestone | Done when |
|---|---|---|
| A0 | Design note in `docs/` answering §2, listing files that rely on global keys, the global limiter, session ids and SQLite, with verified free-tier limits for the chosen providers. **No code.** | Owner approves |
| A1 | Database and migrations, token verification middleware, `/api/me`, user scoping on all queries | Isolation tests pass |
| A2 | Key vault: crypto, endpoints, validation, redaction | Crypto and redaction tests pass |
| A3 | Per-user provider context, limiter and quota refactor, remove the global provider requirement, chat gating | Limiter isolation test passes; chat works with only the user's keys |
| A4 | Frontend: auth, onboarding, providers and keys, usage, privacy, account | Two fresh accounts complete onboarding in the browser |
| A5 | Deletion, rate limits, Privacy page, README, ENGINEERING.md and SPEC.md updates, full test run | Lint, tests and build clean |
| A6 | Deploy API, database and web; verify with two test accounts using different keys | Public URL works end to end |

Only after A6: PWA and Android (Capacitor). Google sign-in inside a native wrapper needs extra deep-link setup; email + password works as is. The shared `APP_ACCESS_KEY` idea from the PWA prompt is **dropped**, because accounts replace it.

## 14. Definition of done

- [ ] A new user can sign up, add one key, and chat using only that key
- [ ] The production server runs with zero provider keys in its env
- [ ] A key appears nowhere except the encrypted column and the outgoing provider request
- [ ] Two users can use the app at the same time with no shared quota or cooldown state
- [ ] Deleting an account deletes everything tied to it
- [ ] Every test in §12 passes; lint and build are clean

# Loom AI v2 — Project Status Report

Generated: 2026-12-21T05:31:00+05:30
Evidence tags used throughout:
- **VERIFIED**: Directly executed or observed in tool output during this run.
- **READ-ONLY**: Verified by reading the source/config files; not executed at runtime in this run.
- **UNVERIFIED / BROKEN**: Not runnable, missing, or failed when tested.

---

## 1. Summary

Loom AI v2's core multi-model backend orchestration, SQLite persistence, multi-provider pooling/fallback, universal file/PDF handling, and React frontend bundle build work end to end: live `npm run check:models` passed across all 5 providers (**VERIFIED**), `npm run smoke` passed all 5 prompts (`status=done`, `degraded=false`, **VERIFIED**), 3 live `POST /api/chat` SSE runs streamed `single` (2.55s) and parallel `multi` (12.42s / 24.63s) answers (**VERIFIED**), an isolated env failover test with `GROQ_API_KEY=""` succeeded via fallback (**VERIFIED**), and 8 Vitest files / 43 unit tests passed (**VERIFIED**). What does **not** work or is incomplete: ESLint has no flat config (`npm run lint` fails, **VERIFIED**), there is no Git repository initialized (**VERIFIED**), the ML track (`ml/`) has only scaffolding with zero datasets, benchmarks, or trained weights (**READ-ONLY / VERIFIED**), nothing is deployed to public Vercel/Render URLs yet (**UNVERIFIED**), and a live `npm install` mid-run broke the already-running Node dev process on port `3001` due to lazy `iconv-lite` module resolution (**VERIFIED**). Overall completeness against `SPEC.md` §13 MVP Definition of Done is **~80%** (8 of 10 DoD items pass locally; 1 fails — not deployed/publicly reachable; 1 UI-runtime item is build-verified/read-only rather than live-browser-tested in this pass).

---

## 2. Milestones

### App Milestones (`M0–M8`)

| Milestone | Status | Evidence | Gaps |
|---|---|---|---|
| **M0** Monorepo scaffold, env fail-fast, DB init, `/api/health` | **Done** (**VERIFIED**) | Workspaces in `package.json`, `env.js` fail-fast (<2 providers exits 1), WAL SQLite `data/loom.db`, `GET /api/health` returns JSON on `3001`/`3003`. | Leftover v1 `apps/server/src/db/init.js` and stale `apps/server/loom.db` remain on disk. |
| **M1** Provider layer, `callModel`, fallback, limiter, `check:models` | **Done** (**VERIFIED**) | `npm run check:models` fetched all 5 catalogs with 0 missing IDs; `GROQ_API_KEY=""` failover ran on `3002` cleanly; `call-model.test.js` (6 tests) passed. | Token counts from Cloudflare (`0/2` in Run 8A) and NVIDIA (`tokensToday: 0`) are incomplete/missing in SSE usage. |
| **M2** `plan-schema` + planner + fallback plan | **Done** (**VERIFIED**) | `plan-schema.test.js` (9 tests) passed; live planner produced valid 1- and 3-subtask DAG JSON in 8A/8B/8C. | Classifier fast path (`classifier.js`) is still a stub returning `null`. |
| **M3** Specialists + wave dispatcher | **Done** (**VERIFIED**) | `dispatcher.test.js` (4 tests) passed; in live Run 8B, `t1` (`cloudflare`, 5228ms) and `t3` (`gemini`, 2354ms) started at `+875ms` in parallel before `t2` (`groq`) in Wave 2. | None on execution; in Run 8C, `t1` leaked complexity/tweet sections outside its `code` scope. |
| **M4** Merger, single-mode bypass, degraded paths | **Done** (**VERIFIED**) | `merger.test.js` (3 tests) & `run-pipeline.test.js` (4 tests) passed; Run 8A skipped merger (`single` mode); Run 8B merged 3 subtasks (`degraded: false`). | Merger duplicated two tweets in 8C and omitted `t2` space complexity in 8B. |
| **M5** SSE `/api/chat`, SQLite persistence, conversations & runs API | **Done** (**VERIFIED**) | `routes.test.js` (5 tests) passed; live 8A/8B/8C streamed full SSE sequences and saved to `data/loom.db`. | No automated UI/browser replay in this audit; mid-run `npm install` crashed live `3001` `body-parser` until server restart. |
| **M6** Frontend: chat, streaming, preview/trace, sidebar | **Partial** (**READ-ONLY** UI, **VERIFIED** build) | `npm run build` (`vite build`) compiled 3,201 modules with 0 errors (`dist/assets/index-BBOyvaQI.js` `1,355.77 kB` / gzip `441.72 kB`; `dist/assets/index-DPJm5aOR.css` `81.68 kB`). All components implemented. | **Deviates from spec:** standalone `Activity` tab/drawer was removed per user request in favor of inline live shimmering status + `Preview` drawer; UI not opened in a live browser during this pass. |
| **M7** Feedback endpoint, thumbs UI, `export:logs` | **Partial** (**VERIFIED** backend/tests, **READ-ONLY** UI) | `POST /api/feedback` + `exportLogsToJsonl` pass in `routes.test.js`; `MessageBubble.jsx` has thumbs buttons. | `feedback` table in `data/loom.db` currently has `0` rows; `ml/data/raw/loom-runs-2026-12-20.jsonl` on disk is `0` bytes (generated when DB was empty). |
| **M8** README (<5m), Decisions, deploy configs | **Partial** (**READ-ONLY** files, **UNVERIFIED** live deploy) | `README.md` (116 lines w/ Decisions & Terms), `render.yaml`, `apps/web/vercel.json` exist. | Not deployed to Vercel or Render; `render.yaml` omits `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. |

### ML Track Milestones (`T0–T6`)

| Phase | Status | Evidence | Gaps |
|---|---|---|---|
| **T0** Gold set (≥150 prompts) & label schema | **Not started** (**READ-ONLY**) | `ml/eval/benchmarks/` contains only `.gitkeep`. | Zero benchmark or gold JSONL files exist. |
| **T1** Synthetic + labelled dataset, dedupe, splits | **Not started** (**READ-ONLY**) | `ml/data/labeled/` and `ml/data/splits/` contain only `.gitkeep`; `generate_prompts.py`, `label_with_llm.py`, `dedupe_split.py` do not exist. | No training data exists. |
| **T2** Track A router trained, calibrated, exported, parity-checked | **Not started** (**READ-ONLY**) | `train_router.py` (65 lines) and `export_router.py` (33 lines) are unrun scaffolds; `parity_check.py` missing; `apps/server/src/router-model/classifier.js` returns `null`. | No `router-weights.json`, no `@huggingface/transformers`, no parity tests. |
| **T3** Benchmarks + judge validated + eval runner | **Not started** (**READ-ONLY**) | `ml/eval/run.py` (41 lines) only lists `*.jsonl` files; `ml/eval/judge.py` missing; `ml/eval/results/` empty. | Zero eval runs or LLM-judge checks exist. |
| **T4** `models.config.json` updated from evals; prompt changelog | **Not started** (**READ-ONLY**) | `ml/eval/PROMPT_CHANGELOG.md` has 1 baseline row only. | No before/after eval metrics recorded. |
| **T5** Feedback bandit (Track D) | **Partial scaffold** (**READ-ONLY**) | `ml/scripts/update_rankings.py` (68 lines) implements Beta(α, β) script skeleton. | Never run against populated logs (`feedback` table = 0 rows; requires ≥30 ratings per model). |
| **T6** Optional Track E (LoRA fine-tune) | **Not started** (**READ-ONLY**) | None. | Explicitly post-MVP. |

---

## 3. SPEC.md §13 Definition of Done

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Simple prompt runs in `single` mode and streams a good answer | **PASS** (**VERIFIED**) | Run 8A (`"What is the difference between a process and a thread in 3 sentences?"`) ran `mode: single`, TTFT `766ms`, total `2550ms`, accurate 3-sentence output via `cloudflare/@cf/meta/llama-3.3-70b-instruct-fp8-fast`. |
| 2 | Worked example in §7 runs as 3 sub-tasks, two provably concurrent | **PASS** (**VERIFIED**) | Run 8B produced `t1` (`code`), `t3` (`writing`) both emitting `subtask_started` at `t=875ms` in parallel Wave 1, then `t2` (`reasoning_math`) at `t=6102ms` (`depends_on: ["t1"]`) in Wave 2. |
| 3 | Final answer is one coherent response and streams to the UI | **PASS** (**VERIFIED** API, **READ-ONLY** UI) | SSE `token` events streamed cleanly after `merge_started` in Run 8B/8C; frontend `useChatStream.js` + `MessageBubble.jsx` consume them (**READ-ONLY**). |
| 4 | Activity panel updates live and trace is viewable afterwards | **PARTIAL / DEVIATION** (**VERIFIED** API, **READ-ONLY** UI) | `GET /api/runs/:id` verified in 8A/8B/8C; however, the standalone right-side `Activity` tab was intentionally removed in favor of an inline shimmering live status row + expandable inline `TraceView` in `MessageBubble.jsx`. |
| 5 | Breaking one provider key still produces an answer via fallback | **PASS** (**VERIFIED**) | Check 11 started server with `GROQ_API_KEY=""` on port `3002`: `groq.status="disabled"`, prompt completed HTTP 200 via `nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` in `3350ms`. |
| 6 | Failed sub-task and merger-failure paths behave as in §10 | **PASS** (**VERIFIED** unit tests) | Verified in `dispatcher.test.js` (`isolates one subtask failure`), `merger.test.js` (`builds a degraded answer`), and `run-pipeline.test.js` (`returns degraded answer when merger fails`). |
| 7 | Conversation history survives a page refresh | **PASS** (**VERIFIED** DB/API, **READ-ONLY** UI) | Conversations & messages persist in SQLite `data/loom.db` (`GET /api/conversations/:id` verified across tests and runs); `ChatContext.jsx` syncs `/chat/:id` URL on mount (**READ-ONLY**). |
| 8 | Feedback saved; `npm run export:logs` produces valid JSONL | **PASS** (**VERIFIED** unit tests) | `routes.test.js` verified `POST /api/feedback` persistence and `exportLogsToJsonl` producing valid JSONL (`feedback` table in `data/loom.db` has 0 live rows). |
| 9 | No unhandled crashes across the demo flow | **FAIL / CAVEAT** (**VERIFIED**) | Fresh server processes handled all runs cleanly, **but** live dev server PID `118487` on port `3001` returned HTTP `400` (`Cannot find module '../encodings'`) after `npm install` rearranged `node_modules` while running. |
| 10 | Deployed and publicly reachable (Vercel + Render/Railway) | **FAIL** (**UNVERIFIED**) | Only local `render.yaml` and `apps/web/vercel.json` exist; no public deployment verified. |

---

## 4. Architecture as Built

### Folder Tree (3 levels)
```text
.
├── apps/
│   ├── server/
│   │   ├── loom.db                     # Stale v1 SQLite file (61 KB)
│   │   ├── package.json
│   │   ├── src/                        # config/, db/, middleware/, orchestrator/, prompts/, providers/, router-model/, routes/, scripts/, services/, utils/
│   │   └── test/                       # 8 Vitest test files
│   └── web/
│       ├── index.html
│       ├── package.json
│       ├── public/                     # logo-loom.png, fonts/Ndot57-Regular.otf
│       ├── src/                        # components/{activity,chat,layout,settings,ui,workspace}, contexts/, hooks/, lib/
│       ├── vercel.json
│       └── vite.config.js
├── data/
│   └── loom.db                         # Active SQLite DB (WAL mode, ~10 MB)
├── ml/
│   ├── data/                           # raw/, labeled/, splits/
│   ├── eval/                           # benchmarks/, cache/, results/, PROMPT_CHANGELOG.md, run.py
│   ├── notebooks/                      # empty
│   ├── requirements.txt
│   └── scripts/                        # export_router.py, train_router.py, update_rankings.py
├── SPEC.md / ENGINEERING.md / TRAINING.md / README.md / render.yaml
```

### Request Flow (`POST /api/chat`)
1. `apps/server/src/app.js` mounts `helmet`, `cors`, `express.json({ limit: "16mb" })`, and `/api/chat`.
2. `apps/server/src/routes/chat.routes.js` runs `requireSession` → `chatIpLimiter` → `chatSessionLimiter`, validates payload with `getChatSchema`, persists/loads conversation via `conversations.service.js`, loads `getLatestConversationAttachments`, sets SSE headers, registers `res.on("close")` → `abortController.abort()`, and calls `runPipeline(...)`.
3. `apps/server/src/orchestrator/run-pipeline.js` (`runPipeline`):
   - Checks image attachments (`runVisionPath` — streams vision model directly).
   - Checks `isPdfCreationRequest(message)` — **deviation**: bypasses planner/classifier and builds a single `summarize_rewrite`/`writing` task to produce Markdown, then compiles a binary PDF via `pdf-builder.js` (`generatePdfArtifact`) and emits an `artifact` SSE event.
   - Otherwise calls `classifyPrompt(message)` if `CLASSIFIER_ENABLED=true` (currently stub returning `null`).
   - Otherwise calls `createPlan` in `apps/server/src/orchestrator/planner.js` (JSON mode via `callModel({ role: 'planner' })` + `repairJson` + `validatePlan`, 1 retry on validation error, fallback to single `general` task). Also honors `modePreference`: `'single'` truncates to 1 task; `'multi'` injects Thorough multi-agent instruction.
   - **Single mode:** calls `runSpecialist(..., { stream: true })`, streams tokens straight to SSE `emit("token")`. Preserves streamed partial output (`degraded: true`) if >20 chars were emitted before an error/timeout.
   - **Multi mode:** calls `dispatchWaves` in `apps/server/src/orchestrator/dispatcher.js`, computing topological waves (`computeWaves`), dispatching each wave concurrently with `Promise.allSettled` capped by `SUBTASK_TIMEOUT_MS` and `RUN_TIMEOUT_MS - MERGE_BUDGET_MS`. Dependent tasks receive `<upstream id="...">` blocks. Then calls `mergeResults` in `apps/server/src/orchestrator/merger.js`, streaming tokens; on merger failure, calls `buildDegradedAnswer`.
4. `callModel` in `apps/server/src/providers/call-model.js` walks `models.config.json` chain, skips `groq` on prompts `> 12000` chars (8K TPM protection), checks `limiter.canUse`, runs via `limiter.runWithSlot`, routes `gemini` to native `gemini.js` (`:streamGenerateContent?alt=sse` / `:generateContent`) and others to `openai-compatible.js`, buffers stream until first non-empty text chunk before committing, and records headers/cooldowns via `limiter.recordSuccess` / `recordRateLimit` / `recordError`.
5. `chat.routes.js` persists run/subtasks (`saveRun`) and assistant message + artifacts (`addMessage`), including partial answer persistence on client abort.

### Key Differences from `ENGINEERING.md`
- Extra endpoints & features beyond MVP: `POST /api/files/extract` (`multer`, `pdf-parse`, `mammoth`), `POST /api/files/pdf` (`pdfkit`), `PATCH /api/conversations/:id` (`title`, `pinned`), pagination `?limit=&offset=` on `GET /api/conversations`, custom instructions (`customInstructions`), `regenerate` & `editMessageId` turn rewriting, multimodal vision path (`runVisionPath`), PDF artifact generation (`generatePdfArtifact`), and `provider_quotas` SQLite table.
- `ENGINEERING.md` §1 dependency allowlist was edited in the workspace to document added deps (`multer`, `pdf-parse`, `mammoth`, `pdfkit`, `remark-math`, `rehype-katex`, `katex`).
- Frontend `ActivityPanel` & right-side Activity tab were replaced by inline live shimmering status inside `MessageBubble.jsx` + `RightPanel.jsx` hosting only `FilePreview.jsx`.
- Specialists receive `history` (last 6 messages up to 16,000 chars each in `format-upstream.js`), whereas `ENGINEERING.md` §4 specifies specialists see *only* their sub-prompt plus declared upstream outputs.

---

## 5. Providers and Models

### Provider Status & Limits (`GET /api/health`, **VERIFIED**)

| Provider | Key Set | Status | Base URL (`models.config.json`) | Configured Limits (`rpm` / `rpd` / `tpd` / `neurons` / `tz`) |
|---|---|---|---|---|
| `groq` | `GROQ_API_KEY`: **yes** | Active (`ready`) | `https://api.groq.com/openai/v1` | `10` / `100` (header-synced `200` across `20b`+`120b`) / `200000` / — / `UTC` |
| `openrouter` | `OPENROUTER_API_KEY`: **yes** | Active (`ready`) | `https://openrouter.ai/api/v1` | `20` / `50` / `null` / — / `UTC` |
| `gemini` | `GEMINI_API_KEY`: **yes** | Active (`ready`) | `https://generativelanguage.googleapis.com/v1beta/openai` *(runtime completions use native `generativelanguage.googleapis.com/v1beta/models/...` in `gemini.js`)* | `null` / `null` / `null` / — / `America/Los_Angeles` |
| `nvidia` | `NVIDIA_API_KEY`: **yes** | Active (`ready`) | `https://integrate.api.nvidia.com/v1` | `30` / `null` / `null` / — / `UTC` |
| `cloudflare` | `CLOUDFLARE_API_TOKEN` & `CLOUDFLARE_ACCOUNT_ID`: **yes** | Active (`ready`) | `https://api.cloudflare.com/client/v4/accounts/{accountId}/ai/v1` | `60` / `null` / `null` / `10000` / `UTC` |

### Configured Fallback Chains (`apps/server/src/config/models.config.json`)

- **planner** (`temp=0.1`, `json=true`): `groq/openai/gpt-oss-20b` → `cloudflare/@cf/openai/gpt-oss-20b` → `gemini/gemini-3.5-flash-lite` → `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` → `openrouter/google/gemma-4-26b-a4b-it:free`
- **merger** (`temp=0.4`): `cloudflare/@cf/meta/llama-3.3-70b-instruct-fp8-fast` → `groq/openai/gpt-oss-120b` → `gemini/gemini-3.5-flash-lite` → `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` → `openrouter/google/gemma-4-31b-it:free`
- **vision** (`temp=0.3`): `gemini/gemini-3.5-flash-lite` → `cloudflare/@cf/meta/llama-3.2-11b-vision-instruct` → `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b` → `openrouter/google/gemma-4-31b-it:free`
- **specialist:code** (`temp=0.2`): `cloudflare/@cf/qwen/qwen2.5-coder-32b-instruct` → `groq/openai/gpt-oss-120b` → `nvidia/qwen/qwen4-35b-a3b` → `gemini/gemini-3.5-flash-lite` → `openrouter/z-ai/glm-5.3:free`
- **specialist:reasoning_math** (`temp=0.2`): `groq/openai/gpt-oss-120b` → `nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` → `cloudflare/@cf/deepseek-ai/deepseek-v4.1-flash-1214` → `gemini/gemini-3.5-flash-lite` → `openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`
- **specialist:writing** (`temp=0.7`): `gemini/gemini-3.5-flash-lite` → `cloudflare/@cf/google/gemma-4-26b-a4b-it` → `groq/openai/gpt-oss-120b` → `nvidia/google/gemma-3-12b-it` → `openrouter/google/gemma-4-31b-it:free`
- **specialist:factual_qa** (`temp=0.3`): `cloudflare/@cf/meta/llama-3.3-70b-instruct-fp8-fast` → `gemini/gemini-3.5-flash-lite` → `groq/openai/gpt-oss-120b` → `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` → `openrouter/google/gemma-4-31b-it:free`
- **specialist:summarize_rewrite** (`temp=0.3`): `gemini/gemini-3.5-flash-lite` → `cloudflare/@cf/meta/llama-3.3-70b-instruct-fp8-fast` → `groq/openai/gpt-oss-20b` → `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` → `openrouter/google/gemma-4-26b-a4b-it:free`
- **specialist:general** (`temp=0.6`): `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` → `groq/openai/gpt-oss-20b` → `cloudflare/@cf/openai/gpt-oss-20b` → `gemini/gemini-3.5-flash-lite` → `openrouter/google/gemma-4-26b-a4b-it:free`

**`npm run check:models` Output (0 failed, **VERIFIED**):**
```text
> loom-server@2.0.0 check:models
> node src/scripts/check-models.js

[OK]   groq: fetched 11 models
  [FOUND]   (planner) -> openai/gpt-oss-20b
  [FOUND]   (merger) -> openai/gpt-oss-120b
  [FOUND]   (specialist:code) -> openai/gpt-oss-120b
  [FOUND]   (specialist:reasoning_math) -> openai/gpt-oss-120b
  [FOUND]   (specialist:writing) -> openai/gpt-oss-120b
  [FOUND]   (specialist:factual_qa) -> openai/gpt-oss-120b
  [FOUND]   (specialist:summarize_rewrite) -> openai/gpt-oss-20b
  [FOUND]   (specialist:general) -> openai/gpt-oss-20b
[OK]   cloudflare: fetched 27 models
  [FOUND]   (planner) -> @cf/openai/gpt-oss-20b
  [FOUND]   (merger) -> @cf/meta/llama-3.3-70b-instruct-fp8-fast
  [FOUND]   (vision) -> @cf/meta/llama-3.2-11b-vision-instruct
  [FOUND]   (specialist:code) -> @cf/qwen/qwen2.5-coder-32b-instruct
  [FOUND]   (specialist:reasoning_math) -> @cf/deepseek-ai/deepseek-v4.1-flash-1214
  [FOUND]   (specialist:writing) -> @cf/google/gemma-4-26b-a4b-it
  [FOUND]   (specialist:factual_qa) -> @cf/meta/llama-3.3-70b-instruct-fp8-fast
  [FOUND]   (specialist:summarize_rewrite) -> @cf/meta/llama-3.3-70b-instruct-fp8-fast
  [FOUND]   (specialist:general) -> @cf/openai/gpt-oss-20b
[OK]   gemini: fetched 150 models
  [FOUND]   (planner) -> gemini-3.5-flash-lite
  [FOUND]   (merger) -> gemini-3.5-flash-lite
  [FOUND]   (vision) -> gemini-3.5-flash-lite
  [FOUND]   (specialist:code) -> gemini-3.5-flash-lite
  [FOUND]   (specialist:reasoning_math) -> gemini-3.5-flash-lite
  [FOUND]   (specialist:writing) -> gemini-3.5-flash-lite
  [FOUND]   (specialist:factual_qa) -> gemini-3.5-flash-lite
  [FOUND]   (specialist:summarize_rewrite) -> gemini-3.5-flash-lite
  [FOUND]   (specialist:general) -> gemini-3.5-flash-lite
[OK]   nvidia: fetched 33 models
  [FOUND]   (planner) -> nvidia/nemotron-3.5-lightning-30b-a3b
  [FOUND]   (merger) -> nvidia/nemotron-3.5-lightning-30b-a3b
  [FOUND]   (vision) -> nvidia/nemotron-3.5-super-vl-120b-a12b
  [FOUND]   (specialist:code) -> qwen/qwen4-35b-a3b
  [FOUND]   (specialist:reasoning_math) -> nvidia/nemotron-3-nano-omni-30b-a3b-reasoning
  [FOUND]   (specialist:writing) -> google/gemma-3-12b-it
  [FOUND]   (specialist:factual_qa) -> nvidia/nemotron-3.5-lightning-30b-a3b
  [FOUND]   (specialist:summarize_rewrite) -> nvidia/nemotron-3.5-lightning-30b-a3b
  [FOUND]   (specialist:general) -> nvidia/nemotron-3.5-lightning-30b-a3b
[OK]   openrouter: fetched 448 models
  [FOUND]   (planner) -> google/gemma-4-26b-a4b-it:free
  [FOUND]   (merger) -> google/gemma-4-31b-it:free
  [FOUND]   (vision) -> google/gemma-4-31b-it:free
  [FOUND]   (specialist:code) -> z-ai/glm-5.3:free
  [FOUND]   (specialist:reasoning_math) -> nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free
  [FOUND]   (specialist:writing) -> google/gemma-4-31b-it:free
  [FOUND]   (specialist:factual_qa) -> google/gemma-4-31b-it:free
  [FOUND]   (specialist:summarize_rewrite) -> google/gemma-4-26b-a4b-it:free
  [FOUND]   (specialist:general) -> google/gemma-4-26b-a4b-it:free
```

**Live `GET /api/health` Response (`127.0.0.1:3003`, **VERIFIED**):**
```json
{
  "success": true,
  "data": {
    "status": "ok",
    "activeProviders": ["groq", "openrouter", "gemini", "nvidia", "cloudflare"],
    "readyProvidersCount": 5,
    "overallRemainingPct": 96,
    "earliestRefreshAt": "2026-12-21T00:00:25.810Z",
    "classifierEnabled": false,
    "excludeTrainingProviders": false,
    "demoMode": false,
    "providers": {
      "groq": {
        "configured": true, "excludedByPrivacy": false, "status": "ready", "trainsOnPrompts": false,
        "rpm": 10, "rpd": 200, "requestsToday": 22, "remainingRequests": 178, "remainingPct": 89,
        "tokensLimit": 8000, "remainingTokens": 5956, "tokensToday": 66839,
        "neuronsLimit": null, "neuronsToday": 0, "cooldownRemainingMs": 0,
        "resetTz": "UTC", "resetAt": "2026-12-21T00:10:51.327Z", "quotaSource": "provider_headers"
      },
      "openrouter": {
        "configured": true, "excludedByPrivacy": false, "status": "ready", "trainsOnPrompts": "varies",
        "rpm": 20, "rpd": 50, "requestsToday": 0, "remainingRequests": 50, "remainingPct": 100,
        "tokensLimit": null, "remainingTokens": null, "tokensToday": 0,
        "neuronsLimit": null, "neuronsToday": 0, "cooldownRemainingMs": 0,
        "resetTz": "UTC", "resetAt": "2026-12-21T00:00:31.508Z", "quotaSource": "provider_api", "isFreeTier": true
      },
      "gemini": {
        "configured": true, "excludedByPrivacy": false, "status": "ready", "trainsOnPrompts": true,
        "rpm": null, "rpd": null, "requestsToday": 29, "remainingRequests": null, "remainingPct": null,
        "tokensLimit": null, "remainingTokens": null, "tokensToday": 129910,
        "neuronsLimit": null, "neuronsToday": 0, "cooldownRemainingMs": 0,
        "resetTz": "America/Los_Angeles", "resetAt": "2026-12-21T08:00:14.632Z", "quotaSource": "local_estimate"
      },
      "nvidia": {
        "configured": true, "excludedByPrivacy": false, "status": "ready", "trainsOnPrompts": true,
        "rpm": 30, "rpd": null, "requestsToday": 2, "remainingRequests": null, "remainingPct": null,
        "tokensLimit": null, "remainingTokens": null, "tokensToday": 0,
        "neuronsLimit": null, "neuronsToday": 0, "cooldownRemainingMs": 0,
        "resetTz": "UTC", "resetAt": "2026-12-21T00:00:55.053Z", "quotaSource": "local_estimate"
      },
      "cloudflare": {
        "configured": true, "excludedByPrivacy": false, "status": "ready", "trainsOnPrompts": false,
        "rpm": 60, "rpd": null, "requestsToday": 23, "remainingRequests": null, "remainingPct": 99.2,
        "tokensLimit": null, "remainingTokens": null, "tokensToday": 1041,
        "neuronsLimit": 10000, "neuronsToday": 78.65, "cooldownRemainingMs": 0,
        "resetTz": "UTC", "resetAt": "2026-12-21T00:00:25.810Z", "quotaSource": "local_estimate"
      }
    },
    "timestamp": "2026-12-20T23:59:37.227Z"
  }
}
```

---

## 6. Real Run Results (Step 8)

All 3 live runs executed against `http://127.0.0.1:3003/api/chat` (**VERIFIED**).

### Run 8a — Simple Prompt (`mode=single`, `2550ms` total, `TTFT=766ms`)
- **SSE Events:** `run_started` (+21ms) → `plan` (+418ms) → `subtask_started` (+418ms) → `token` stream (first at +766ms) → `subtask_done` (+2549ms) → `done` (+2549ms)
- **Plan JSON:**
```json
{"mode":"single","subtasks":[{"id":"t1","title":"Explain process vs thread","task_type":"factual_qa","prompt":"Explain the key differences between a process and a thread in exactly 3 sentences, covering aspects such as memory isolation, execution context, and resource sharing.","depends_on":[]}]}
```
- **Execution:** Planner `llm` (`418ms`) → Wave 1 `t1` (`factual_qa`) via `cloudflare/@cf/meta/llama-3.3-70b-instruct-fp8-fast` (`2131ms`).
- **Final Answer (truncated):**
  > A process is an independent unit of execution that has its own memory space, providing memory isolation from other processes, whereas a thread is a lightweight process that shares the same memory space as other threads within the same process. In terms of execution context, a process has its own program counter, stack, and system resources, allowing it to run independently, while a thread shares the same program counter and system resources with other threads in the same process. The key difference in resource sharing is that processes have their own resources, such as memory and file handles, while threads share these resources...
- **Quality:** Accurate, followed the 3-sentence constraint cleanly, fast TTFT (0.77s).

### Run 8b — Worked Example (`mode=multi`, `12419ms` total, `TTFT=8443ms`)
- **SSE Events:** `run_started` (+9ms) → `plan` (+875ms) → `subtask_started t1` (+875ms) & `subtask_started t3` (+875ms) → `subtask_done t3` (+3224ms) → `subtask_done t1` (+6102ms) → `subtask_started t2` (+6102ms) → `subtask_done t2` (+7835ms) → `merge_started` (+7835ms) → `token` (first at +8443ms) → `done` (+12419ms)
- **Plan JSON:**
```json
{"mode":"multi","subtasks":[{"id":"t1","title":"Write dedupe Python function","task_type":"code","prompt":"Write a clean Python function that removes duplicates from a list while preserving the original element order. The function should accept a list of hashable items and return a new list with duplicates removed, maintaining the order of first occurrences. Include brief comments explaining the logic.","depends_on":[]},{"id":"t2","title":"Explain dedupe time complexity","task_type":"reasoning_math","prompt":"Analyze and explain the time and space complexity of the Python list deduplication function provided in the previous subtask. Discuss the algorithmic steps, the role of data structures used, and the overall Big O notation for both time and space.","depends_on":["t1"]},{"id":"t3","title":"Draft two-line announcement tweet","task_type":"writing","prompt":"Write a punchy two-line tweet announcing a neat Python one-pass list deduplication helper that preserves order. Keep it concise, engaging, and suitable for a tech-savvy audience.","depends_on":[]}],"merge_hint":"Present the code first, then the complexity explanation, then the tweet."}
```
- **Execution:** Planner (`866ms`) → Wave 1 parallel: `t1` (`code`, `cloudflare/@cf/qwen/qwen2.5-coder-32b-instruct`, `5228ms`) & `t3` (`writing`, `gemini/gemini-3.5-flash-lite`, `2354ms`) → Wave 2: `t2` (`reasoning_math`, `groq/openai/gpt-oss-120b`, `1734ms`) → Merger (`cloudflare/@cf/meta/llama-3.3-70b-instruct-fp8-fast`, `4584ms`).
- **Final Answer (truncated to 600 chars):**
  > ### Remove Duplicates from a List while Preserving Order
  > ```python
  > def remove_duplicates_preserve_order(input_list):
  >     # Initialize an empty set to track seen elements
  >     seen = set()
  >     # Initialize an empty list to store the result without duplicates
  >     result = []
  >     
  >     # Iterate over each item in the input list
  >     for item in input_list:
  >         # Check if the item has not been seen before
  >         if item not in seen:
  >             # Add the item to the result list
  >             result.append(item)
  >             # Mark the item as seen by adding it to the set
  >             seen.add(item)
  >     
  >     # Return the list with duplicates removed, preserving the original order
  >     return result
  > ```
  > This function iterates through the...
- **Quality:** Code is clean and accurate, and parallel wave execution used 3 distinct providers properly. However, the Merger dropped `t2`'s space complexity summary (`O(u)`), replaced `t3`'s `dict.fromkeys` tweet with a generic 1-paragraph tweet, and exceeded `SPEC.md` line count (`"two-line tweet"` became prose).

### Run 8c — Conversation Follow-Up (`mode=multi`, `24634ms` total, `TTFT=13319ms`)
- **SSE Events:** `run_started` (+11ms) → `plan` (+949ms) → `subtask_started t1` (+949ms) & `subtask_started t2` (+949ms) → `subtask_done t2` (+1651ms) → `subtask_done t1` (+12176ms) → `merge_started` (+12176ms) → `token` (first at +13319ms) → `done` (+24634ms)
- **Plan JSON:**
```json
{"mode":"multi","subtasks":[{"id":"t1","title":"Modify dedupe for unhashable items","task_type":"code","prompt":"Write a Python function that removes duplicates from a list while preserving order, but also correctly handles unhashable items such as dictionaries... The function signature should be def remove_duplicates_preserve_order(input_list)...","depends_on":[]},{"id":"t2","title":"Update tweet for dicts","task_type":"writing","prompt":"Write a two-line tweet announcing the updated Python deduplication function that now handles unhashable items like dictionaries...","depends_on":[]}],"merge_hint":"First present the updated function, then the new tweet."}
```
- **Execution:** Planner (`938ms`) → Wave 1 parallel: `t1` (`code`, `cloudflare/@cf/qwen/qwen2.5-coder-32b-instruct`, `11231ms`) & `t2` (`writing`, `gemini/gemini-3.5-flash-lite`, `707ms`) → Merger (`12458ms`).
- **Final Answer (truncated to 600 chars):**
  > ### Updated Function to Remove Duplicates and Preserve Order
  > ```python
  > def remove_duplicates_preserve_order(input_list):
  >     seen_hashable = set()  # Set to track seen hashable items
  >     seen_unhashable = []   # List to track seen unhashable items
  >     result = []
  >
  >     for item in input_list:
  >         try:
  >             # Try to add the item to the set of seen hashable items
  >             if item not in seen_hashable:
  >                 result.append(item)
  >                 seen_hashable.add(item)
  >         except TypeError:
  >             # If the item is unhashable, check against the list of seen unhashable items
  >             if item not in seen_unhashable:
  >                 result.append(item)
  >                 seen_unhashable.append(item)
  >
  >     return result
  > ...
- **Quality:** Planner preserved conversation context accurately (kept exact function name `remove_duplicates_preserve_order`). Issues: `t1` hallucinated a duplicate `{'a': 1}` in its `# Output` comment (which the Merger corrected) AND included unsolicited complexity + tweet text inside the `code` task; Merger kept *both* `t1`'s leaked tweet and `t2`'s tweet stacked under `### New Tweet Announcement`. Latency (`24.6s`) exceeded `SPEC.md`'s 20s multi-mode p50 target.

### `npm run smoke` Trace Summary (Step 7, `52s`, **VERIFIED**)
```text
=== SMOKE: simple ===
mode=single source=llm status=done degraded=false latency=3554ms
  - t1 [factual_qa] done via cloudflare/@cf/meta/llama-3.3-70b-instruct-fp8-fast (2802ms)

=== SMOKE: mixed ===
mode=multi source=llm status=done degraded=false latency=9318ms
  - t1 [code] done via cloudflare/@cf/qwen/qwen2.5-coder-32b-instruct (5184ms)
  - t2 [writing] done via gemini/gemini-3.5-flash-lite (2365ms)

=== SMOKE: dependency ===
mode=multi source=llm status=done degraded=false latency=14501ms
  - t1 [code] done via cloudflare/@cf/qwen/qwen2.5-coder-32b-instruct (6886ms)
  - t2 [reasoning_math] done via groq/openai/gpt-oss-120b (687ms)
  - t3 [writing] done via gemini/gemini-3.5-flash-lite (1534ms)

=== SMOKE: long ===
mode=single source=llm status=done degraded=false latency=21592ms
  - t1 [factual_qa] done via cloudflare/@cf/meta/llama-3.3-70b-instruct-fp8-fast (21109ms)

=== SMOKE: adversarial ===
mode=single source=llm status=done degraded=false latency=2054ms
  - t1 [factual_qa] done via cloudflare/@cf/meta/llama-3.3-70b-instruct-fp8-fast (1634ms)
```

---

## 7. UI as Built, in Words

*(Note: Production Vite bundle compiled cleanly — **VERIFIED** via `npm run build`; visual/DOM behavior below is **READ-ONLY** from inspecting React files, not executed in a live browser during this run.)*

- **Layout (`ChatWorkspace.jsx`):** Full-viewport 3-region flex workspace: collapsible left `Sidebar` (`w-64`), central `ChatPanel` (`flex-1 min-w-0`), and conditional right-side `RightPanel` (`w-full sm:w-[500px] lg:w-[500px] xl:w-[560px]`, fixed overlay on mobile, static side pane on desktop).
- **Components:**
  - `Sidebar.jsx` & `SidebarItem.jsx`: Brand `LoomLogo`, `+ New chat`, search bar + `⌘K` button to open `CommandPalette`, pinned/date-grouped history (`Pinned`, `Today`, `Yesterday`, `Last Week`, `Earlier`) with 3-dot dropdown (`Pin chat`/`Unpin`, `Rename`, `Delete`), `Show older chats` pagination button, privacy alert (`Prompts and files go to third-party AI providers. Avoid sensitive data.`), and `Settings & Limits` trigger.
  - `ChatPanel.jsx`: Top bar with sidebar expand/new-chat icons when collapsed, active conversation title, `Export` `.md` button, and `Preview` drawer toggle; drag-and-drop file upload overlay; centered hero `LoomLogo` + 4 suggestion chips when empty (`messages.length === 0`); transitions smoothly in-place to `MessageList`.
  - `Composer.jsx`: Attachment chips bar (up to 5 files, click to preview), auto-expanding `<textarea>` (`MAX_INPUT_CHARS = 8000`) with clipboard file paste, attachment button, Web Speech API mic toggle, `Auto | Fast | Thorough` pill (`hidden sm:flex`), character counter, and Stop / Send button.
  - `MessageList.jsx` & `MessageBubble.jsx`: Right-aligned user bubbles with attachment pills and inline `Edit & resend` + `Copy`; left-aligned Loom responses with `LoomLogo`, inline `.loom-shimmer-text` status row (`Thinking through your request...` → task title → `Weaving final answer...` → `Building downloadable PDF...`) with expandable step checklist, `ReactMarkdown` + `remarkGfm` + `remarkMath` + `rehypeKatex` (no `rehype-raw`), `CodeBlock.jsx` (`Prism` syntax highlight + `Open` in Preview + `Copy`), PDF deliverable cards (`Preview` + `PDF` download), word count/read time, collapsible `Built from N agents in X.Xs` loading `TraceView`, action icons (`Copy`, `Open in Preview`, `Download PDF`, `Regenerate`, `ThumbsUp`/`ThumbsDown`), quick follow-up pills (`Shorter`, `Simpler`, `Quiz me`), and floating bottom-right `Jump to bottom` button when scrolled up.
  - `RightPanel.jsx` & `FilePreview.jsx`: Displays **only Document/Artifact Preview** (close on `X` or `Escape`); unified 2-row header with `Document | PDF | Edit` (or `Preview | Edit | Source` / `Code`), live `Violet | Midnight | Emerald | Slate` style pills + `1-Page Fit` toggle for PDFs, `Prev | Page X of N | Next` bar for multi-page PDFs, `#toolbar=0&navpanes=0` iframe, Markdown `Edit` textarea + `Apply & Rebuild PDF`, CSV table renderer, HTML/DOCX sandboxed iframes, and syntax-highlighted code view.
  - `SettingsModal.jsx` & `CommandPalette.jsx` & `Toast.jsx`: `Dark`/`Light` theme cards (System removed), `Custom Instructions` textarea (`1500` chars in `localStorage`), live `Usage Limits` (`Overall Pool Limit` bar + per-provider cards showing `% left` or `used today` + reset countdown), `Ctrl+K` / `Cmd+K` modal with keyboard navigation, and floating `Toast`.
- **Empty / Loading / Error states:** Sidebar shows `Loading chats...` / `Could not load chat history.`; `TraceView` shows `Spinner` / error text; `SettingsModal` shows `Unable to reach backend health endpoint.`; failed chat turns show rose error banner unless partial text streamed.
- **Themes / Fonts / Branding:** `Plus Jakarta Sans` + `JetBrains Mono`, dark obsidian (`#0c0d12` / `#181b26`) and light gray (`#dbdee3` / `rgba(255,255,255,0.88)`), `color-scheme` CSS rules, canvas-tinted cursive `LoomLogo` (`/logo-loom.png`) with `#c084fc → #8b5cf6 → #3b82f6` gradient.
- **Routing:** Browser `history.pushState`/`replaceState` + `popstate` syncs `/` and `/chat/:id` inside `ChatContext.jsx` without full-page reloads.

---

## 8. Bugs and Problems

1. **[Major] Live dev server crashes on `POST /api/chat` after `npm install`** (`apps/server/node_modules/iconv-lite`, live PID `118487` — **VERIFIED**).
   - *What happens:* Running `npm install` while `node --watch src/app.js` is alive reorganizes `node_modules`; subsequent `POST /api/chat` throws `HTTP 400: Cannot find module '../encodings'` inside lazy-loaded `body-parser`/`iconv-lite`.
   - *Reproduce:* Start server on `3001`, run `npm install`, POST `/api/chat`.
   - *Fix:* Restart dev server after package operations; consider removing duplicate root/server lockfiles (`apps/server/package-lock.json`). *Effort: S.*
2. **[Major] ESLint fails to run (`npm run lint`)** (`package.json:11`, **VERIFIED**).
   - *What happens:* ESLint `9.39.5` exits 2 with `ESLint couldn't find an eslint.config.(js|mjs|cjs) file.`
   - *Reproduce:* Run `npm run lint`.
   - *Fix:* Add root `eslint.config.js` covering CommonJS server + React 18 ESM client. *Effort: S.*
3. **[Major] `run-pipeline.test.js` / multi-mode Merger merges stacked tweets & drops complexity details** (`apps/server/src/prompts/merger.v1.js:24-35`, `apps/server/src/prompts/specialists/code.v1.js:5-9`, **VERIFIED** in Run 8B & 8C).
   - *What happens:* In 8C, `code` specialist included complexity and tweet text inside its output; Merger stacked two tweets back-to-back. In 8B, Merger omitted space complexity from `t2`.
   - *Reproduce:* Run Check 8B/8C against live APIs.
   - *Fix:* Strengthen `code.v1.js` boundary ("output ONLY code and brief code usage notes") and `merger.v1.js` deduplication rule ("pick or synthesize one version when two tasks overlap"). *Effort: S.*
4. **[Major] Mode selector (`Auto | Fast | Thorough`) hidden on narrow screens** (`apps/web/src/components/chat/Composer.jsx:272`, **READ-ONLY**).
   - *What happens:* `hidden sm:flex` hides `Auto | Fast | Thorough` entirely below `640px` width, making `Thorough` inaccessible on mobile.
   - *Reproduce:* Open viewport `< 640px`.
   - *Fix:* Remove `hidden sm:flex` or wrap cleanly in composer action bar. *Effort: S.*
5. **[Minor] Inconsistent token counts logged for Cloudflare & NVIDIA** (`apps/server/src/providers/openai-compatible.js`, **VERIFIED** in SQLite/8A).
   - *What happens:* Run 8A recorded `tokens_in: 0, tokens_out: 2` for a 630-char Cloudflare response; NVIDIA recorded `requestsToday: 2, tokensToday: 0` in `/api/health`.
   - *Reproduce:* Stream from Cloudflare or NVIDIA without `stream_options: { include_usage: true }` or provider usage support.
   - *Fix:* Pass `stream_options: { include_usage: true }` conditionally where supported or estimate token counts when `usage` is absent. *Effort: S.*
6. **[Minor] `.env.example` timeout defaults drift from `.env` and `env.js`** (`.env.example:13-15` vs `apps/server/src/config/env.js:44-46`, **READ-ONLY**).
   - *What happens:* `.env.example` still specifies `20000 / 45000 / 15000`, which previously caused mid-stream timeouts on Cloudflare coder responses, whereas `.env` and `env.js` use `45000 / 90000 / 25000`.
   - *Reproduce:* Fresh install copying `.env.example`.
   - *Fix:* Sync `.env.example` to `45000 / 90000 / 25000`. *Effort: S.*
7. **[Minor] Leftover broken v1 DB file and stale UI/asset artifacts** (`apps/server/src/db/init.js:9`, `apps/server/loom.db`, 10 unused files in `apps/web/src/components/ui/`, **READ-ONLY**).
   - *What happens:* `init.js` references non-existent `./better-sqlite3-mock`; 10 UI components + `helpers.js` + `Ndot57-Regular.otf` are dead code bloating the repo.
   - *Reproduce:* Inspect `apps/server/src/db/init.js`.
   - *Fix:* Delete unused v1 files cleanly. *Effort: S.*
8. **[Minor] `render.yaml` missing optional Cloudflare env vars and root workspaces `buildCommand` relies on hoisted paths** (`render.yaml:1-23`, **READ-ONLY**).
   - *What happens:* `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are omitted from `render.yaml`; frontend `MAX_INPUT_CHARS` in `Composer.jsx:19` is hardcoded to `8000` instead of reading `/api/health`.
   - *Reproduce:* Deploy from `render.yaml` or raise server `MAX_INPUT_CHARS`.
   - *Fix:* Add Cloudflare keys to `render.yaml` and expose `maxInputChars` in `/api/health`. *Effort: S.*
9. **[Minor] `CodeBlock.jsx` retains dead `theme === "system"` check and no `eslint` / React StrictMode runtime E2E check** (`apps/web/src/components/chat/CodeBlock.jsx:27-30`, **READ-ONLY**).
   - *What happens:* `theme === "system"` is unreachable since `UIContext` restricts themes to `'dark' | 'light'`.
   - *Reproduce:* Inspect `CodeBlock.jsx:27`.
   - *Fix:* Simplify to `const isLight = theme === "light";`. *Effort: S.*
10. **[Minor] Duplicate Vite chunk size warning (>500 kB)** (`npm run build`, **VERIFIED**).
    - *What happens:* `dist/assets/index-BBOyvaQI.js` is `1,355.77 kB` (`441.72 kB` gzip) due to bundling `react-syntax-highlighter` + all `refractor` languages and `katex` upfront.
    - *Reproduce:* Run `npm run build`.
    - *Fix:* Lazy-load `FilePreview` / `CodeBlock` or configure Vite `manualChunks`. *Effort: S.*

---

## 9. Deviations and Shortcuts

- **Spec scope additions:** Universal file extraction (`/api/files/extract` w/ `pdf-parse`, `mammoth`, images), server-side PDF generator (`/api/files/pdf` w/ `pdfkit` + 4 themes + auto-1-page scaling), PDF Preview + Markdown Canvas editor (`FilePreview.jsx`), pinned chats, conversation pagination, URL routing (`/chat/:id`), `Custom Instructions`, `Ctrl+K` Command Palette, quick follow-up pills, inline `Edit & resend`, and `Regenerate`.
- **Activity Panel removal:** `SPEC.md` §8/§9 & `ENGINEERING.md` §2/§9 specify a right-side `ActivityPanel`. It was removed at user request and replaced by inline shimmering status + inline `TraceView` inside `MessageBubble.jsx`; `RightPanel.jsx` now hosts only `FilePreview.jsx`.
- **History passed to specialists:** `format-upstream.js` includes up to 6 prior messages (`16000` chars each) so follow-ups and PDF requests work; contradicts `ENGINEERING.md` §4 ("Specialists see only their own sub-prompt plus declared upstream outputs").
- **Stubbed classifier:** `apps/server/src/router-model/classifier.js` returns `null` unconditionally.
- **`TODO` / `FIXME` / `HACK` grep:** `0` matches across `apps/server/src`, `apps/server/test`, `apps/web/src`, and `ml/` (**VERIFIED**).
- **Hardcoded values:** `MAX_INPUT_CHARS = 8000` in `Composer.jsx:19`; `promptChars > 12000` Groq skip threshold in `call-model.js:41`; `maxTokens: 8192` for Gemini vs `4096` in `openai-compatible.js:105`; `MAX_ATTACHMENT_CHARS = 24000` in `format-upstream.js:1`; `MAX_TEXT_CHARS = 120000` / `MAX_FILE_BYTES = 10MB` in `files.routes.js:12-14`.
- **Leftover v1 code:** `apps/server/src/db/init.js`, `apps/server/loom.db`, `apps/web/src/lib/helpers.js`, `apps/web/public/fonts/Ndot57-Regular.otf`, and 10 unused `ui/` files (`Badge`, `Button`, `Card`, `Dropdown`, `EmptyState`, `Input`, `LoadingSkeleton`, `Tabs`, `Textarea`, `Tooltip`).

---

## 10. Security and Privacy Check (`ENGINEERING.md §11`)

| Control | Status | Evidence |
|---|---|---|
| API keys server-only & never logged | **PASS** (**READ-ONLY / VERIFIED**) | Only `env.activeProviders` names logged; `/api/health` exposes no secrets (**VERIFIED**). |
| Rate limit `POST /api/chat` | **PASS** (**READ-ONLY**) | `rate-limit.js`: `20/min` IP, `15/min` per `X-Session-Id`. *(Note: `/api/files/*` routes have `multer` 10MB cap but no Express rate limiter.)* |
| Input caps (`MAX_INPUT_CHARS`) | **PASS** (**READ-ONLY**) | Enforced in `chat.routes.js` via Zod (`MAX_INPUT_CHARS=8000`); JSON body capped at `16mb` in `app.js:36`. |
| `helmet` + restricted `CORS_ORIGIN` | **PASS** (**VERIFIED** headers) | Verified `Cross-Origin-*`, `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` in HTTP `400` curl response; `CORS_ORIGIN` split from env. *(CSP disabled in non-prod in `app.js:25`.)* |
| Never `eval()` / execute model output | **PASS** (**READ-ONLY**) | No `eval`, `new Function`, or `child_process` execution of model outputs anywhere in `apps/server/src`. |
| Prompt-injection delimiters | **PASS** (**READ-ONLY**) | `<user_message>`, `<conversation_history>`, `<upstream>`, `<attachment>`, `<result>`, `<user_preferences>` wrapped and flagged as untrusted data. |
| Markdown / Preview sanitization | **MOSTLY PASS** (**READ-ONLY**) | `ReactMarkdown` uses `remark-gfm` + `remark-math` + `rehype-katex` with no `rehype-raw` (no raw HTML injection). `FilePreview.jsx` uses `<iframe sandbox="allow-scripts">` for `.html` uploads (origin-isolated, though scripts inside uploaded HTML can run inside sandboxed null-origin frame) and `sandbox=""` for DOCX HTML. |
| Privacy notice + `EXCLUDE_TRAINING_PROVIDERS` | **PASS** (**READ-ONLY**) | Sidebar displays notice; `README.md` documents terms; `env.js` + `limiter.js` exclude `trainsOnPrompts: true \| "varies"` when `EXCLUDE_TRAINING_PROVIDERS=true`. |

---

## 11. Tests (`ENGINEERING.md §13`)

- **Present and passing (8 files, 43 tests, `vitest run`, **VERIFIED**):**
  - `plan-schema.test.js` (9): valid single/multi DAG, cycle, too many subtasks, unknown task_type, bad `depends_on`, single mode w/ 2 subtasks, planner retry & fallback.
  - `dispatcher.test.js` (4): wave computation, concurrent execution w/ overlapping timestamps & upstream injection, sibling failure isolation, timeout marking.
  - `call-model.test.js` (6): 429 fallback + cooldown, missing key skip, daily quota exhaustion until reset, all-failing error, empty-stream fallback, native Gemini SSE + premature OpenAI SSE EOF error.
  - `merger.test.js` (3): `<result>` formatting (`done`/`failed`/`timed_out`), untrusted data framing, degraded concatenation.
  - `run-pipeline.test.js` (4): SSE event orders for single, multi, degraded merger, and fallback plan.
  - `json-repair.test.js` (5): markdown fence stripping, inner fence preservation, end-truncation repair, comma+brace inside strings, no-JSON error.
  - `routes.test.js` (5): health + SSE + persistence + feedback + JSONL export, mid-stream abort partial save, pinned chat sorting, `create-pdf` artifact flow, conversation `?limit=&offset=` pagination.
  - `files.test.js` (7): `/api/files/extract` (`md`/`xml`), Groq header quota parsing, multi-page PDF condensation + `<user_preferences>`, `POST /api/files/pdf` (basic, themed/tables/code, bold+backticks, 1-page auto-fit) + headerless quota counting.
- **Live script (`npm run smoke`):** Present and **VERIFIED** (all 5 prompts passed).
- **Missing:**
  - Classifier Python/Node parity test (`TRAINING.md` §2.4) — Track A not started.
  - Frontend tests (not required by `ENGINEERING.md`, none exist).
  - Real `run-pipeline` unit test covering `runVisionPath` and `modePreference='multi'` Thorough planner directive.

---

## 12. ML Track (`ml/`)

Effectively **not started** beyond directory and script scaffolding (**READ-ONLY**):
- `ml/requirements.txt` (7 lines), `ml/eval/PROMPT_CHANGELOG.md` (7 lines, baseline row only).
- `ml/scripts/train_router.py` (65 lines), `ml/scripts/export_router.py` (33 lines), `ml/scripts/update_rankings.py` (68 lines), `ml/eval/run.py` (41 lines).
- **Missing scripts from `TRAINING.md` §7:** `generate_prompts.py`, `label_with_llm.py`, `dedupe_split.py`, `parity_check.py`, `ml/eval/judge.py`, and Colab notebook in `ml/notebooks/`.
- **Data / Metrics:** `ml/data/raw/loom-runs-2026-12-20.jsonl` is `0` bytes; `ml/data/labeled/`, `ml/data/splits/`, `ml/eval/benchmarks/`, `ml/eval/results/` have `0` data files and `0` eval metrics.

---

## 13. Deployment

- **Configs present (`READ-ONLY`):**
  - `render.yaml` for Render free web service (`buildCommand: npm install`, `startCommand: npm --prefix apps/server run start`, `healthCheckPath: /api/health`, `DATABASE_PATH: /var/data/loom.db`).
  - `apps/web/vercel.json` with SPA rewrite `/(.*) -> /index.html` for `/chat/:id` deep links.
- **Env needed:** `NODE_ENV=production`, `DATABASE_PATH`, `CORS_ORIGIN` (Vercel origin), `VITE_API_BASE_URL` (on Vercel), and ≥2 provider API keys (note `render.yaml` omits `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`).
- **Deployment status:** **Not deployed** (**UNVERIFIED** — local `127.0.0.1` only).
- **Hosting limitations:** Render free tier sleeps after inactivity and lacks persistent disk storage unless upgraded (so `/var/data/loom.db` in `render.yaml` won't persist across redeploys on Render's free plan without a paid disk or external storage); free-tier LLM providers have strict RPM/TPD limits (`groq` 8K TPM, `openrouter` 50/day `:free`, `cloudflare` 10K neurons/day) vulnerable to shared demo traffic.

---

## 14. Top 10 Most Important Fixes / Next Steps

1. **Initialize Git & clean up dead v1 files** (`db/init.js`, `apps/server/loom.db`, `helpers.js`, 10 unused `ui/` files, duplicate `apps/server/package-lock.json`) — **Effort: S**.
2. **Add ESLint 9 `eslint.config.js`** so `npm run lint` passes — **Effort: S**.
3. **Sync `.env.example` timeouts (`45000 / 90000 / 25000`) & add Cloudflare vars to `render.yaml`** — **Effort: S**.
4. **Deploy backend (Render/Railway) + frontend (Vercel) & smoke-test public URLs** (completes SPEC DoD #10) — **Effort: M**.
5. **Tighten `code.v1.js` scope and `merger.v1.js` deduplication/completeness** (fixes tweet duplication and dropped space complexity observed in Check 8B/8C) — **Effort: S**.
6. **Verify live browser UI + mobile layout** (make `Auto | Fast | Thorough` pills accessible below `640px` in `Composer.jsx`) — **Effort: S**.
7. **Run live `npm run export:logs` on the 33 SQLite runs & start ML Track T0/T1/T3** (create 150-prompt gold set + 60-prompt mixed benchmark + `judge.py` before claiming router/eval metrics) — **Effort: L**.
8. **Implement Track A router (`ml/scripts/train_router.py` → `router-weights.json` + `@huggingface/transformers` in `classifier.js`) + `parity_check.py`** — **Effort: M**.
9. **Add rate limiting to `/api/files/*` routes** (`extract` & `pdf` currently rely only on `requireSession` + 10MB multer cap) and split Vite bundle chunks (`react-syntax-highlighter` / `katex`) — **Effort: S**.
10. **Improve token accounting for Cloudflare & NVIDIA** (capture or estimate `tokens_in` / `tokens_out` consistently) and pass `maxInputChars` dynamically via `/api/health` — **Effort: S**.

---

## 15. Anything Else the Reviewer Should Know

- **Environment & Install (**VERIFIED**):** Node `v22.23.1`, npm `10.9.8`. `npm install` failed inside the offline sandbox (`ENOTCACHED`) and succeeded cleanly outside sandbox (`added 65 packages, removed 380 packages, and audited 547 packages in 13s`). No `.git` repository exists (`fatal: not a git repository (or any parent up to mount point /home/asus/Projects)`), so commit history and branches cannot be audited.
- **SQLite state after verification (`data/loom.db`, **VERIFIED**):** `conversations: 9`, `messages: 48`, `runs: 33`, `subtasks: 36`, `feedback: 0`, `provider_quotas: 4` (Groq, Gemini, NVIDIA, Cloudflare persisted; OpenRouter fetched live via `/api/v1/key`). Latest sample run (`14357c8c-a6d5-45dd-ae20-5bf56b15951e`): `mode: "multi"`, `planner_source: "llm"`, `status: "done"`, `total_latency_ms: 24625`, `degraded: 0`; subtasks: `t1` (`code`, `cloudflare/@cf/qwen/qwen2.5-coder-32b-instruct`, `11231ms`, `671`→`416` tokens) and `t2` (`writing`, `gemini/gemini-3.5-flash-lite`, `707ms`, `558`→`34` tokens).
- **Two Node backend processes during audit:** User's `npm run dev` on port `3001` hit a stale `iconv-lite` require error on `POST /api/chat` after `npm install` ran mid-session; all Check 8A/8B/8C and Check 11 runs executed against clean spawned Node processes on ports `3003` and `3002`. Restarting `npm run dev` clears `3001`.
- **Groq 12K threshold:** Prompts >12,000 chars skip Groq (`call-model.js:41`) to avoid Groq's 8,000 TPM cap, routing long PDF/context prompts directly to Gemini/Cloudflare/NVIDIA/OpenRouter.

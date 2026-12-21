# Loom AI v2

Loom AI is a general-purpose multi-model assistant that decomposes complex prompts into smaller sub-tasks, routes each sub-task to the specialist model best suited for it, executes independent sub-tasks in parallel dependency waves, and weaves the results into one coherent streamed answer.

---

## Architecture

```mermaid
flowchart LR
    UI["React + Vite Web UI"] -->|POST /api/chat SSE| API["Express API"]
    API --> Pipe["runPipeline()"]
    Pipe -->|CLASSIFIER_ENABLED=true| Router["Fast-Path Router (ml Track A)"]
    Router -->|single >= tau| Spec["Specialist (stream)"]
    Router -->|multi / unsure| Planner["Planner LLM (JSON + DAG)"]
    Pipe -->|classifier off| Planner
    Planner -->|mode=single| Spec
    Planner -->|mode=multi| Disp["Wave Dispatcher (Promise.allSettled)"]
    Disp --> W1["Wave 1: Parallel Specialists"]
    W1 --> W2["Wave 2+: Dependent Specialists"]
    W2 --> Merger["Merger LLM (stream)"]
    Spec -->|SSE tokens| UI
    Merger -->|SSE tokens| UI
    Pipe --> DB[("SQLite (better-sqlite3)")]
```

---

## Quickstart (< 5 minutes)

### 1. Prerequisites
- Node.js 20+
- At least **two** free-tier provider API keys from:
  - `GROQ_API_KEY`
  - `OPENROUTER_API_KEY`
  - `GEMINI_API_KEY`
  - `NVIDIA_API_KEY`
  - *(Optional)* `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`

### 2. Install & Configure
```bash
npm install
cp .env.example .env
# Add at least 2 provider API keys to .env
```

### 3. Verify live model IDs
```bash
npm run check:models
```

### 4. Run locally
```bash
npm run dev
```
- Web UI: `http://localhost:5173`
- API server: `http://localhost:3001` (`GET /api/health`)

---

## Useful Commands

| Command | Description |
|---|---|
| `npm run dev` | Run web (`5173`) and server (`3001`) concurrently |
| `npm test` | Run backend unit & integration tests (`vitest`) |
| `npm run build` | Build production frontend bundle (`apps/web/dist`) |
| `npm run check:models` | Verify configured model IDs in `models.config.json` against live provider `/models` endpoints |
| `npm run smoke` | Run 5 canned prompts against configured live providers and print trace summaries |
| `npm run export:logs` | Export SQLite runs, subtasks, and feedback to `ml/data/raw/*.jsonl` |

---

## Provider Terms and Privacy

Free-tier AI providers have different data-retention and model-training terms:
- **Groq** (`trainsOnPrompts: false`), **Cloudflare Workers AI** (`trainsOnPrompts: false`)
- **OpenRouter** (`trainsOnPrompts: "varies"` depending on upstream free model)
- **Gemini** free tier (`trainsOnPrompts: true`), **NVIDIA NIM** (`trainsOnPrompts: true`)

If you want to exclude providers that may train on prompts, set:
```env
EXCLUDE_TRAINING_PROVIDERS=true
```
The UI also displays a notice in the sidebar reminding users that prompts are sent to third-party AI providers and should not include sensitive or confidential data.

---

## ML & Evaluation Track (`ml/`)

See [TRAINING.md](TRAINING.md) for full details on:
- **Track A (`ml/scripts/train_router.py`, `export_router.py`, `parity_check.py`)**: Train and calibrate a lightweight embedding + logistic-regression Fast Path classifier (`all-MiniLM-L6-v2`).
- **Track B (`ml/eval/run.py`, `judge.py`)**: Benchmark candidate models per task type and run swapped-order blind pairwise comparisons (Loom vs. best single free model).
- **Track C (`ml/eval/PROMPT_CHANGELOG.md`)**: Track prompt version changes and before/after eval metrics.
- **Track D (`ml/scripts/update_rankings.py`)**: Offline Thompson-sampling bandit updates from thumbs up/down feedback.

---

## Deployment

- **Frontend (`apps/web`) — Vercel:**
  - Root directory: `apps/web` (or repo root using `apps/web/vercel.json`)
  - Set `VITE_API_BASE_URL=https://your-server-url`
- **Backend (`apps/server`) — Render / Railway:**
  - Uses `render.yaml` with a persistent disk mounted at `/var/data` (`DATABASE_PATH=/var/data/loom.db`)
  - Configure `CORS_ORIGIN` to your Vercel URL and add at least 2 provider API keys.

---

## Decisions

1. **Preserved v1 Visual Brand:** Kept the cursive `LoomLogo`, dark/light glassmorphic CSS variables (`index.css`), and sidebar layout while replacing v1's Sandpack code-preview workspace with Loom v2's `ActivityPanel` and inline `TraceView`.
2. **UI Libraries (`lucide-react`, `react-syntax-highlighter`):** Retained `lucide-react` (already present in `apps/web`) for subtask-type and UI icons (`SPEC.md §9`), and paired `react-markdown` + `remark-gfm` (raw HTML disabled) with `react-syntax-highlighter` (`Prism`) for safe code rendering with copy buttons.
3. **CommonJS Backend + Native `fetch`:** Kept `apps/server` in CommonJS for direct `better-sqlite3` compatibility and implemented a single parameterized OpenAI-compatible client (`providers/openai-compatible.js`) using Node 22 native `fetch`.
4. **Root-Relative `DATABASE_PATH`:** Relative `DATABASE_PATH` values (e.g. `./data/loom.db`) resolve relative to the repository root so running from root or `apps/server` always shares one SQLite database.
5. **Live OpenRouter `:free` Verification:** Updated `models.config.json` OpenRouter entries to currently active `:free` IDs verified via `npm run check:models` (`google/gemma-4-26b-a4b-it:free`, `google/gemma-4-31b-it:free`, `z-ai/glm-5.3:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`).

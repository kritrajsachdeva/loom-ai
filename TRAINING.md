# TRAINING.md — What "training" means for Loom AI (and what is realistic)

This is the ML / data track. It lives in `ml/` (Python) and feeds results back into the Node app through config files and small exported artifacts. Product scope is in `SPEC.md`. Code rules are in `ENGINEERING.md`.

---

## 0. Honest summary (read this first)

**The constraint:** Loom AI uses free/cheap hosted APIs (Groq, OpenRouter, Gemini, NVIDIA NIM and others; see ENGINEERING.md §5.1). You **cannot** fine-tune the models behind those APIs and keep using them there. A fine-tuned model has to be hosted somewhere you control, which costs money and time. So "train the specialist models" is **not** an MVP task.

**What is realistic and still real work, in priority order:**

| Track | What | Needs a GPU? | Ships as |
|---|---|---|---|
| **A** | Train a small **task router** (classifier) that labels a prompt as one of the 6 task types or `multi` | No (CPU or free Colab) | A small JSON weights file loaded by the Node server |
| **B** | **Benchmark** all candidate models per task type and use the results to choose each role's primary and fallback models | No | An updated `models.config.json` |
| **C** | **Tune prompts** (planner, merger, specialists) against the eval set | No | New prompt versions |
| **D** | **Feedback-driven model selection** from thumbs up/down (a small bandit) | No | A recomputed ranking |
| **E** | *(Optional, later)* LoRA fine-tune one small specialist | Yes (free Colab/Kaggle for training, but you must host it) | Only if A–D show a real gap |

**Rules:**
- No training work starts until pipeline milestone **M5** (ENGINEERING.md §15) works end to end, because the pipeline generates the data.
- Tracks A and B are the core. C and D are cheap and worth doing. E is explicitly out of the MVP.
- The demo and any write-up may only claim what was actually run, with real numbers from `ml/eval/results/`.

## 1. Labels

Six task types (identical strings to the app) plus one routing-only label:

`code`, `reasoning_math`, `writing`, `factual_qa`, `summarize_rewrite`, `general`, and **`multi`** (the prompt needs two or more different skills).

The classifier is deliberately simple: single-skill prompts get routed directly (the Fast Path), and everything labelled `multi` or low-confidence goes to the LLM planner, which does the real decomposition. The classifier does **not** try to split prompts.

## 2. Track A — Train the router

### 2.1 Data

Target: **300–500 labelled prompts per class** (roughly 2,000–3,500 total) plus a hand-made **gold set of ≥ 150** examples (≥ 20 per class) that is never used for training.

Sources, in order of usefulness:
1. **Synthetic prompts** generated with a free API model, one label at a time, with explicit diversity instructions: different lengths, tones, levels of detail, typos, casual and formal phrasing. For `multi`, generate prompts that clearly need 2–3 different skills.
2. **Public instruction datasets** for realism. Check each dataset's licence before use. Keep any benchmark you evaluate on **out** of training data to avoid contamination.
3. **Real Loom logs** (`npm run export:logs`) once the app runs. Only use prompts from you and your team, or from people who agreed to it.
4. **Hand-written gold set** by the team. Write it first. It is the ground truth.

Labelling:
- Label with an LLM using two different models. Where they **disagree**, a human decides. Human-review at least 10% of the agreed labels as a sanity check.
- Store as JSONL:

```json
{"id":"c-0001","prompt":"...","label":"code","source":"synthetic|public|logged|gold","labeler":"llm-agree|human","split":"train|val|test"}
```

Splitting:
- Deduplicate near-duplicates (normalised text + embedding similarity) **before** splitting, so copies do not leak across splits.
- Stratified 80/10/10 for the synthetic/public/logged data. The gold set is the final test set and is only used once per model version.

### 2.2 Model

1. **Baseline (do this first):** sentence embeddings (a small model such as `all-MiniLM-L6-v2`) + logistic regression. Evaluate on val and gold.
2. Try a small MLP head only if the baseline misses the targets.
3. Fine-tune a small encoder (MiniLM or DistilBERT size) only if the above both miss the targets. It is more work and rarely needed for 7 classes.
4. **Calibrate** the probabilities (temperature scaling or `CalibratedClassifierCV`), because the Fast Path threshold `CLASSIFIER_TAU` is only meaningful if the confidences are calibrated.

### 2.3 Targets

- Macro-F1 ≥ **0.90** on the gold set; per-class recall ≥ 0.85.
- **Wrong fast-path rate ≤ 3%**: among prompts sent down the Fast Path (confidence ≥ τ), at most 3% may be mislabelled. Choose τ on the validation set to meet this, then confirm on gold.
- Inference p95 < 100 ms on the server CPU, and memory small enough for the free host (check the actual limit of the chosen host).

### 2.4 Export and Node integration

- Export for the logistic-regression case as one JSON file: `{ labels, coef, intercept, embedding_model, tau, version, trained_on, metrics }`, written to `apps/server/src/router-model/router-weights.json`.
- In Node, compute embeddings with `@huggingface/transformers` (transformers.js, ONNX) using the same embedding model, then do the dot product, softmax and threshold. Verify the ONNX model ID exists before depending on it.
- **Parity test:** Python and Node must agree on the predicted label for ≥ 99% of 100 sample prompts. Put this in `ml/scripts/parity_check.py` plus a vitest in the server.
- Controlled by `CLASSIFIER_ENABLED` and `CLASSIFIER_TAU`. With it off, the app must behave exactly as before.
- Record `planner_source = 'classifier'` on runs that used the Fast Path.

## 3. Track B — Benchmark and choose models

### 3.1 Benchmark sets (`ml/eval/benchmarks/`)

- **Per task type:** 40–60 prompts each, covering easy, medium and hard.
- **Mixed-skill set:** ≥ 60 prompts that each need 2–3 skills. This is the set that tests the whole Loom idea.
- Keep these separate from classifier training data.

### 3.2 Grading

- **Programmatic checks where possible:**
  - `code`: run unit tests inside an isolated Python subprocess with a timeout. **This runs only in `ml/`, never in the Node server.**
  - `reasoning_math`: exact match on the final numeric or short answer.
- **LLM-as-judge for the rest:**
  - Rubric: correctness, completeness, clarity, instruction-following.
  - **Pairwise** comparisons with randomised order, and run each pair twice with the order swapped. Disagreement between the two orders counts as a tie.
  - The judge model must **not** be a candidate in the comparison, to reduce self-preference bias.
  - Validate the judge: hand-label ~30 pairs and report agreement. Target ≥ 75%. If lower, fix the rubric before trusting any results.

### 3.3 What to run

1. Every candidate model in the registry on each task type's set → per-type ranking.
2. **Loom pipeline vs. best single model** on the mixed set → win / tie / loss rates.
3. Loom with Fast Path on vs. off → quality, latency and request count.

Command: `python -m ml.eval.run --suite <task_type|mixed|all>` → writes `ml/eval/results/<date>.json` and a readable table.

### 3.4 Using the results

- A script proposes a **diff** to `models.config.json` (primary and fallback order per role). A human approves it. Nothing auto-edits config.
- **Decision rule:** if Loom wins or ties on fewer than 60% of mixed-set prompts against the best single model, say so. Then tune prompts (Track C), reduce decomposition (stricter "default to single"), and re-run. Do not hide a negative result.

## 4. Track C — Prompt tuning

- Every prompt file has a `VERSION` (ENGINEERING.md §6) recorded on each run.
- For each change: run the relevant eval suites, compare against the previous version, and **keep the change only if it improves the metric**. Keep a short changelog table (version, change, metric before and after) in `ml/eval/PROMPT_CHANGELOG.md`.
- Most likely wins: the planner's few-shot examples (stop over-splitting) and the merger's rules (coherence, no repetition).

## 5. Track D — Feedback-driven model selection

Still no GPU. This is a small, honest bandit, not deep learning.

- For each `task_type` and each candidate model, keep Beta(α, β) counts from sub-task thumbs up/down (`feedback` table).
- Choose the primary among the top K candidates by **Thompson sampling**, with a small exploration rate (default 10%).
- Guardrails: no shifting until a model has ≥ 30 ratings for that task type; only choose among models already in the registry and passing the benchmark floor; **disabled when `DEMO_MODE=true`** so the demo is deterministic.
- Recompute with a script (`ml/scripts/update_rankings.py`) and output a config diff for human approval, same as Track B.
- Expect sparse feedback at hackathon scale. Describe this as a prototype of online model selection, not as a trained model.

## 6. Track E — Optional LoRA fine-tune (post-MVP)

Only consider this if the benchmarks show **one task type where every available free model scores poorly** *and* you have roughly 1–2k high-quality examples for it.

- Train a LoRA/QLoRA adapter on a small open model using a free Colab or Kaggle GPU. Compare against the base model on a held-out set.
- Serving needs infrastructure you control (a GPU host or a paid inference endpoint). Free APIs will not host it. That is why it is not in the MVP.
- Risks: poor data quality, regressions on other skills, hosting cost. Document the result either way.

## 7. Repo layout for `ml/`

```
ml/
├── requirements.txt              # scikit-learn, sentence-transformers, pandas, numpy, requests
├── data/
│   ├── raw/                      # exported Loom logs  (GITIGNORED: contains user text)
│   ├── labeled/                  # labelled JSONL
│   └── splits/                   # train / val / test / gold
├── scripts/
│   ├── generate_prompts.py       # synthetic data via free API
│   ├── label_with_llm.py         # two-model labelling + disagreement report
│   ├── dedupe_split.py
│   ├── train_router.py
│   ├── export_router.py          # writes router-weights.json
│   ├── parity_check.py
│   └── update_rankings.py        # Track D
├── eval/
│   ├── benchmarks/               # per-type + mixed sets
│   ├── judge.py
│   ├── run.py
│   ├── results/                  # dated JSON + tables
│   ├── cache/                    # cached model responses (GITIGNORED)
│   └── PROMPT_CHANGELOG.md
└── notebooks/
    └── train_router.ipynb        # Colab-friendly wrapper
```

Python 3.10+. API keys are read from the same `.env` as the app. Record the dataset version, model version and metrics in each exported artifact.

## 8. Phases and acceptance

| Phase | Work | Done when |
|---|---|---|
| T0 | Gold set written, label schema fixed | ≥ 150 gold examples, ≥ 20 per class |
| T1 | Synthetic + labelled dataset, dedupe, splits | ≥ 300 per class, disagreement report reviewed |
| T2 | Track A baseline trained, calibrated, exported, parity-checked, wired behind `CLASSIFIER_ENABLED` | Targets in §2.3 met, or an honest report of the gap |
| T3 | Benchmarks + judge validated + eval runner | Per-type rankings and the mixed-set comparison exist in `results/` |
| T4 | `models.config.json` updated from results; prompts tuned | Changelog shows before/after numbers |
| T5 | Feedback bandit (Track D) | Recompute script works on exported logs; guardrails verified |
| T6 | Optional Track E | Only if justified by T3 results |

## 9. Rules

- Never evaluate on data used for training, tuning or few-shot examples.
- Keep eval prompts out of the planner's few-shot examples.
- Dataset, model and prompt versions are recorded with every result.
- Do not execute generated code anywhere except the isolated eval subprocess in `ml/`.
- Do not put real users' prompts in datasets without their consent.
- If a target is missed, publish the real number and the plan, not a rounded-up claim.
- Data generation, labelling and eval runs spend the **same free-tier quotas** as the app. Cache every model response by (model, prompt hash) in `ml/eval/cache/`, run big suites in chunks across days, spread calls over all configured providers, and do not run them right before a demo.

## 10. What you can honestly say in the demo

If, and only if, the work was actually done:
- "We trained a task router on N labelled prompts. It reaches macro-F1 X on a hand-written gold set and sends Y% of prompts down a fast path."
- "We benchmarked K free models per task type and chose each role's model from the results."
- "On a mixed-skill benchmark, Loom's merged answer beat the best single free model in Z% of blind comparisons."
- "Ratings feed a model-selection loop." (Describe it as a prototype.)

Do not claim that the specialist models were fine-tuned unless Track E was done.

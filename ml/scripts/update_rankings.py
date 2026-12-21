"""
Track D: Offline Thompson-sampling bandit to propose models.config.json updates from exported feedback logs.
Respects guardrails: >= 30 ratings per (task_type, model), disabled when DEMO_MODE=true.
"""

import argparse
import json
import os
from collections import defaultdict
from pathlib import Path
import numpy as np

MIN_RATINGS = 30


def load_exported_logs(raw_dir: Path):
    records = []
    for p in sorted(raw_dir.glob("*.jsonl")):
        with p.open("r", encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    records.append(json.loads(line))
    return records


def main():
    if os.getenv("DEMO_MODE", "").lower() == "true":
        print("DEMO_MODE=true: feedback-driven ranking updates are disabled.")
        return

    parser = argparse.ArgumentParser()
    parser.add_argument("--raw-dir", default="ml/data/raw")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    rng = np.random.default_rng(args.seed)
    counts = defaultdict(lambda: defaultdict(lambda: [1, 1]))  # [alpha, beta]

    for rec in load_exported_logs(Path(args.raw_dir)):
        feedback = rec.get("feedback", [])
        if not feedback:
            continue
        rating = feedback[0].get("rating")
        for sub in rec.get("subtasks", []):
            key = f"{sub.get('provider')}:{sub.get('model')}"
            if not sub.get("provider") or not sub.get("model"):
                continue
            ab = counts[sub["task_type"]][key]
            if rating == 1:
                ab[0] += 1
            elif rating == -1:
                ab[1] += 1

    print("=== Feedback Bandit Summary (proposed order, requires human approval) ===")
    for task_type, models in counts.items():
        eligible = {m: ab for m, ab in models.items() if (ab[0] + ab[1] - 2) >= MIN_RATINGS}
        if not eligible:
            print(f"{task_type}: insufficient feedback (< {MIN_RATINGS} ratings)")
            continue
        scored = sorted(
            ((rng.beta(ab[0], ab[1]), m, ab) for m, ab in eligible.items()),
            reverse=True,
        )
        print(f"{task_type}: " + ", ".join(f"{m} (a={ab[0]}, b={ab[1]})" for _, m, ab in scored))


if __name__ == "__main__":
    main()

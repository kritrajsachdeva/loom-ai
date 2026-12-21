"""
Track B: Evaluation runner for per-task-type benchmarks and Loom vs. best-single-model mixed benchmarks.
Usage: python -m ml.eval.run --suite <task_type|mixed|all>
"""

import argparse
import hashlib
import json
from datetime import date
from pathlib import Path

CACHE_DIR = Path("ml/eval/cache")
RESULTS_DIR = Path("ml/eval/results")
BENCHMARKS_DIR = Path("ml/eval/benchmarks")


def prompt_cache_key(model: str, prompt: str) -> str:
    return hashlib.sha256(f"{model}\n{prompt}".encode("utf-8")).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--suite", default="all")
    args = parser.parse_args()

    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    suites = sorted(p.stem for p in BENCHMARKS_DIR.glob("*.jsonl"))
    if not suites:
        print("No benchmark files found in ml/eval/benchmarks/. Add benchmark JSONL files first.")
        return

    summary = {"date": date.today().isoformat(), "suite": args.suite, "benchmarks_found": suites}
    out_file = RESULTS_DIR / f"{date.today().isoformat()}.json"
    out_file.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"Prepared eval run summary at {out_file}")


if __name__ == "__main__":
    main()

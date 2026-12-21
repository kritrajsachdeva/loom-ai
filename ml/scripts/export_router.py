"""
Track A: Export logistic regression router weights to apps/server/src/router-model/router-weights.json.
"""

import json
from pathlib import Path


def export_weights(
    out_path: Path,
    *,
    labels: list[str],
    coef: list[list[float]],
    intercept: list[float],
    embedding_model: str,
    tau: float,
    version: str,
    trained_on: str,
    metrics: dict,
):
    payload = {
        "labels": labels,
        "coef": coef,
        "intercept": intercept,
        "embedding_model": embedding_model,
        "tau": tau,
        "version": version,
        "trained_on": trained_on,
        "metrics": metrics,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"Wrote router weights to {out_path}")

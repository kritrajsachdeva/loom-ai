"""
Track A: Train calibrated task-router classifier (all-MiniLM-L6-v2 + LogisticRegression).
Reads train.jsonl / val.jsonl / gold.jsonl from ml/data/splits/ and saves model bundle for export_router.py.
"""

import argparse
import json
from pathlib import Path
import numpy as np
from sentence_transformers import SentenceTransformer
from sklearn.calibration import CalibratedClassifierCV
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import classification_report, f1_score

LABELS = [
    "code",
    "reasoning_math",
    "writing",
    "factual_qa",
    "summarize_rewrite",
    "general",
    "multi",
]


def load_jsonl(path: Path):
    rows = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--splits-dir", default="ml/data/splits")
    parser.add_argument("--embedding-model", default="sentence-transformers/all-MiniLM-L6-v2")
    parser.add_argument("--out", default="ml/data/labeled/router_bundle.npz")
    args = parser.parse_args()

    splits_dir = Path(args.splits_dir)
    train_rows = load_jsonl(splits_dir / "train.jsonl")
    val_rows = load_jsonl(splits_dir / "val.jsonl")

    encoder = SentenceTransformer(args.embedding_model)
    x_train = encoder.encode([r["prompt"] for r in train_rows], normalize_embeddings=True)
    y_train = np.array([LABELS.index(r["label"]) for r in train_rows])

    x_val = encoder.encode([r["prompt"] for r in val_rows], normalize_embeddings=True)
    y_val = np.array([LABELS.index(r["label"]) for r in val_rows])

    base = LogisticRegression(max_iter=1000, C=2.0)
    clf = CalibratedClassifierCV(base, method="sigmoid", cv=5)
    clf.fit(x_train, y_train)

    val_preds = clf.predict(x_val)
    macro_f1 = f1_score(y_val, val_preds, average="macro")
    print(f"Val macro-F1: {macro_f1:.4f}")
    print(classification_report(y_val, val_preds, target_names=LABELS))


if __name__ == "__main__":
    main()

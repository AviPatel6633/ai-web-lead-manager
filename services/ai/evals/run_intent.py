"""Steps 10.5 and 10.6: classify a visitor's first message, three ways.

    cd services/ai
    python -m evals.run_intent --no-llm                # the trained baseline only (free)
    python -m evals.run_intent                         # + the LLM prompt (needs a key)
    python -m evals.run_intent --predictions FILE      # + the LoRA model's test predictions
                                                       #   (from notebooks/intent_lora.ipynb on Colab)
    python -m evals.run_intent --distill               # 10.6: the LLM labels the training
                                                       #   texts, a small model learns from them
    python -m evals.run_intent --distill --unlabeled first_messages.txt
                                                       # 10.6 with real traffic: one visitor
                                                       #   message per line, labeled by the LLM too

To make first_messages.txt from your database (one first message per chat):

    psql "$DATABASE_URL" -Atc "select distinct on (conversation_id) replace(content, E'\\n', ' ')
      from messages where role = 'user' order by conversation_id, id" > first_messages.txt

Data: evals/golden/intent.jsonl, 125 messages (5 intents x 25), 75 to train
and 50 to test. Prints accuracy, macro F1, cost per 1,000 messages and time per
message for each approach, and the mistakes of the best one.
"""

import argparse
import asyncio
import json
import time
from pathlib import Path

from app.intent import INTENTS, NaiveBayes, classify_with_llm, scores_report
from app.llm import get_llm_client

HERE = Path(__file__).resolve().parent
DATA = HERE / "golden" / "intent.jsonl"
RESULTS = HERE / "results"


def load(path: Path = DATA) -> tuple[list[dict], list[dict]]:
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    return [r for r in rows if r["split"] == "train"], [r for r in rows if r["split"] == "test"]


def run_baseline(train: list[dict], test: list[dict], labels: list[str] | None = None) -> dict:
    model = NaiveBayes().train([r["text"] for r in train], labels or [r["label"] for r in train])
    start = time.perf_counter()
    predicted = [model.predict(r["text"]) for r in test]
    ms = (time.perf_counter() - start) * 1000 / len(test)
    return {**scores_report([r["label"] for r in test], predicted), "cost_per_1k": 0.0, "ms": ms, "predicted": predicted}


async def llm_labels(texts: list[str]) -> tuple[list[str], float, float]:
    """The LLM's label for each text, its total cost, and ms per message."""
    llm = get_llm_client()
    labels, cost, start = [], 0.0, time.perf_counter()
    for text in texts:
        label, usage = await classify_with_llm(llm, text)
        labels.append(label)
        cost += usage.cost_usd
    return labels, cost, (time.perf_counter() - start) * 1000 / len(texts)


async def run_llm(test: list[dict]) -> dict:
    predicted, cost, ms = await llm_labels([r["text"] for r in test])
    return {**scores_report([r["label"] for r in test], predicted), "cost_per_1k": cost / len(test) * 1000, "ms": ms, "predicted": predicted}


def run_predictions(path: Path, test: list[dict]) -> dict:
    """Predictions made elsewhere (the LoRA notebook): one {"text", "predicted"} per test row."""
    made = {json.loads(line)["text"]: json.loads(line)["predicted"] for line in path.read_text().splitlines() if line.strip()}
    missing = [r["text"] for r in test if r["text"] not in made]
    if missing:
        raise SystemExit(f"{len(missing)} test messages have no prediction in {path}, e.g. {missing[0]!r}")
    predicted = [made[r["text"]] for r in test]
    return {**scores_report([r["label"] for r in test], predicted), "cost_per_1k": None, "ms": None, "predicted": predicted}


async def distill(train: list[dict], test: list[dict], unlabeled: list[str] | None = None) -> dict:
    """10.6: the LLM (teacher) labels the training texts, and any unlabeled real
    messages; the small model (student) learns only from those labels. No human
    labels are used for training. Test messages are never used to train."""
    test_texts = {r["text"] for r in test}
    extra = [t for t in dict.fromkeys(unlabeled or []) if t and t not in test_texts]
    texts = [r["text"] for r in train] + extra
    teacher, cost, _ = await llm_labels(texts)
    agreement = sum(t == r["label"] for t, r in zip(teacher, train)) / len(train)
    student = run_baseline([{"text": t} for t in texts], test, labels=teacher)
    return {**student, "teacher_agreement": agreement, "labeling_cost": cost, "student_examples": len(texts)}


def table(results: dict[str, dict]) -> str:
    lines = ["| Approach | Accuracy | Macro F1 | Cost per 1,000 messages | Time per message |", "|---|---:|---:|---:|---:|"]
    for name, r in results.items():
        cost = "–" if r["cost_per_1k"] is None else f"${r['cost_per_1k']:.4f}"
        ms = "–" if r["ms"] is None else f"{r['ms']:.1f} ms"
        lines.append(f"| {name} | {r['accuracy']:.0%} | {r['macro_f1']:.2f} | {cost} | {ms} |")
    return "\n".join(lines)


async def main_async(args) -> dict[str, dict]:
    train, test = load()
    results = {"Naive Bayes on 75 labeled examples": run_baseline(train, test)}
    if not args.no_llm:
        results["LLM prompt, no training"] = await run_llm(test)
    if args.predictions:
        results["LoRA fine-tuned model"] = run_predictions(Path(args.predictions), test)
    if args.distill:
        unlabeled = Path(args.unlabeled).read_text(encoding="utf-8").splitlines() if args.unlabeled else None
        d = await distill(train, test, unlabeled)
        results["Naive Bayes on LLM labels (distilled)"] = d
        print(f"Teacher agreed with the human labels on {d['teacher_agreement']:.0%} of the training texts; labeling cost ${d['labeling_cost']:.4f}; the student learned from {d['student_examples']} messages.\n")
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="Intent classifier comparison (10.5, 10.6)")
    parser.add_argument("--no-llm", action="store_true", help="skip the LLM (no key needed)")
    parser.add_argument("--predictions", help="JSONL of LoRA predictions for the test split")
    parser.add_argument("--distill", action="store_true", help="10.6: train on the LLM's labels")
    parser.add_argument("--unlabeled", help="10.6: a text file of real visitor messages, one per line")
    args = parser.parse_args()
    if args.distill and args.no_llm:
        raise SystemExit("--distill needs the LLM")
    results = asyncio.run(main_async(args))
    print(table(results))
    best_name = max(results, key=lambda k: results[k]["macro_f1"])
    best = results[best_name]
    print(f"\nPer-intent F1 for {best_name}: " + ", ".join(f"{k} {best['f1'][k]:.2f}" for k in INTENTS))
    if best["confusion"]:
        print("Mistakes (gold->predicted): " + ", ".join(f"{k} x{v}" for k, v in sorted(best["confusion"].items())))
    RESULTS.mkdir(exist_ok=True)
    out = {k: {kk: vv for kk, vv in v.items() if kk != "predicted"} for k, v in results.items()}
    (RESULTS / "intent.json").write_text(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()

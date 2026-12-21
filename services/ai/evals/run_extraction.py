"""Step 4.8 (and 4.13): run the golden set through the lead pipeline and report.

    cd services/ai
    python -m evals.run_extraction                          # providers from .env
    python -m evals.run_extraction --providers anthropic,openai,ollama
    python -m evals.run_extraction --model extraction=claude-sonnet-5-5   # try another model (4.12)
    python -m evals.run_extraction --check                  # exit 1 below evals/thresholds.json (CI, 4.10)
    python -m evals.run_extraction --cases evals/golden/feedback.jsonl   # cases from team feedback (8.6)

Needs real API keys; costs a few cents per provider on Haiku. Results are also
written to evals/results/ (git-ignored) for the judge (4.9) and later comparison.
"""

import argparse
import asyncio
import json
import time
from pathlib import Path

from app.config import settings
from app.leads import build_lead
from app.llm import LLMClient, build_client
from app.prompts import PROMPT_VERSIONS
from app.schemas import ChatMessage
from evals.scoring import FIELDS, grade, summarize

HERE = Path(__file__).resolve().parent
GOLDEN = HERE / "golden" / "leads.jsonl"
THRESHOLDS = HERE / "thresholds.json"
RESULTS = HERE / "results"


def load_cases(path: Path = GOLDEN) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


async def run_provider(llm: LLMClient, cases: list[dict], concurrency: int = 4) -> dict:
    limit = asyncio.Semaphore(concurrency)
    results, cost, latencies, errors = [], 0.0, [], []

    async def one(case: dict):
        nonlocal cost
        messages = [ChatMessage(**m) for m in case["messages"]]
        async with limit:
            start = time.perf_counter()
            try:
                lead, usage = await build_lead(llm, "", messages)
            except Exception as exc:  # an eval run reports failures instead of stopping
                errors.append({"id": case["id"], "error": str(exc)})
                return
            latencies.append((time.perf_counter() - start) * 1000)
            cost += sum(u.cost_usd for u in usage)
            r = grade(case, lead)
            r["lead"] = lead.model_dump()
            results.append(r)

    await asyncio.gather(*(one(c) for c in cases))
    results.sort(key=lambda r: r["id"])
    totals = summarize(results)
    totals.update(
        errors=errors,
        cost_usd=cost,
        avg_latency_ms=sum(latencies) / len(latencies) if latencies else 0,
    )
    return {"totals": totals, "results": results}


def report(name: str, run: dict) -> str:
    t = run["totals"]
    lines = [
        f"### {name}",
        "",
        "| field | accuracy |",
        "|---|---|",
        *(f"| {f} | {t['per_field'][f]:.0%} |" for f in FIELDS),
        "",
        f"- cases: {t['cases']} (errors: {len(t['errors'])})",
        f"- field accuracy: {t['field_accuracy']:.0%}",
        f"- invented fields: {t['invented']}",
        f"- score in range: {t['score_in_range']:.0%}",
        f"- intent accuracy: {t['intent_accuracy']:.0%}",
        f"- cost: ${t['cost_usd']:.4f}, average {t['avg_latency_ms']:.0f} ms per lead",
    ]
    return "\n".join(lines)


def check(totals: dict, thresholds: dict) -> list[str]:
    problems = []
    if totals["field_accuracy"] < thresholds["field_accuracy_min"]:
        problems.append(f"field accuracy {totals['field_accuracy']:.0%} < {thresholds['field_accuracy_min']:.0%}")
    if totals["invented"] > thresholds["invented_max"]:
        problems.append(f"{totals['invented']} invented fields > {thresholds['invented_max']}")
    if totals["score_in_range"] < thresholds["score_in_range_min"]:
        problems.append(f"score in range {totals['score_in_range']:.0%} < {thresholds['score_in_range_min']:.0%}")
    if totals["errors"]:
        problems.append(f"{len(totals['errors'])} cases failed")
    return problems


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--providers", default=",".join(settings.provider_order()))
    parser.add_argument("--model", action="append", default=[], help="task=model, e.g. extraction=claude-sonnet-5-5")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--cases", type=Path, default=GOLDEN, help="a JSONL file of cases (default: the golden set)")
    args = parser.parse_args()

    for override in args.model:
        task, model = override.split("=", 1)
        for provider in args.providers.split(","):
            task_map, _ = settings.models_for(provider.strip())
            task_map[task] = model

    cases = load_cases(args.cases)
    print(f"Golden set: {len(cases)} chats · prompts: {PROMPT_VERSIONS['extraction']}, {PROMPT_VERSIONS['lead_summary']}\n")
    thresholds = json.loads(THRESHOLDS.read_text())
    RESULTS.mkdir(exist_ok=True)
    failed = []
    for provider in [p.strip() for p in args.providers.split(",") if p.strip()]:
        run = asyncio.run(run_provider(build_client(provider), cases))
        print(report(provider, run), "\n")
        stamp = time.strftime("%Y%m%d-%H%M%S")
        (RESULTS / f"{stamp}-{provider}.json").write_text(json.dumps(run, indent=1, ensure_ascii=False))
        problems = check(run["totals"], thresholds)
        if problems:
            failed.append(f"{provider}: " + "; ".join(problems))
    if args.check and failed:
        raise SystemExit("Evals below thresholds:\n" + "\n".join(failed))


if __name__ == "__main__":
    main()

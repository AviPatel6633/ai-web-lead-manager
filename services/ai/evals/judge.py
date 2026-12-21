"""Step 4.9: LLM-as-judge for the 10-second summaries, checked against human grades.

    cd services/ai
    python -m evals.judge                     # grade the summaries in golden/summary_grades.jsonl
    python -m evals.judge --results evals/results/<file>.json   # grade a run's summaries

The first form measures the judge itself: how often it agrees with the human
grade (exactly, and within one point). Trust its scores on new summaries only
when that agreement is high.
"""

import argparse
import asyncio
import json
from pathlib import Path

from app.leads import tagged, transcript
from app.llm import LLMClient, build_client
from app.prompts import JUDGE_PROMPT, JUDGE_TOOL
from app.schemas import ChatMessage, LLMUsage
from app.config import settings
from evals.run_extraction import load_cases

HERE = Path(__file__).resolve().parent
GRADES = HERE / "golden" / "summary_grades.jsonl"


async def judge_one(llm: LLMClient, messages: list[ChatMessage], summary: str) -> tuple[int, str, LLMUsage]:
    content = f"Chat:\n{transcript('', messages)}\n\nSummary to grade:\n{summary}"
    result = await llm.generate_structured(
        JUDGE_PROMPT, [ChatMessage(role="user", content=content)], tool=JUDGE_TOOL, task="judge", max_tokens=200
    )
    score = int(result.data.get("score", 0))
    return max(1, min(5, score)), str(result.data.get("reason", "")), tagged(result.usage, "judge")


def agreement(pairs: list[tuple[int, int]]) -> dict:
    """pairs of (human, judge) grades."""
    n = len(pairs) or 1
    return {
        "cases": len(pairs),
        "exact": sum(h == j for h, j in pairs) / n,
        "within_one": sum(abs(h - j) <= 1 for h, j in pairs) / n,
        "mean_abs_diff": sum(abs(h - j) for h, j in pairs) / n,
    }


async def calibrate(llm: LLMClient) -> dict:
    cases = {c["id"]: c for c in load_cases()}
    rows = [json.loads(line) for line in GRADES.read_text(encoding="utf-8").splitlines() if line.strip()]
    pairs = []
    for row in rows:
        messages = [ChatMessage(**m) for m in cases[row["id"]]["messages"]]
        score, reason, _ = await judge_one(llm, messages, row["summary"])
        pairs.append((row["human_grade"], score))
        print(f"| {row['id']} | human {row['human_grade']} | judge {score} | {reason} |")
    return agreement(pairs)


async def grade_run(llm: LLMClient, results_file: Path) -> float:
    cases = {c["id"]: c for c in load_cases()}
    run = json.loads(results_file.read_text(encoding="utf-8"))
    scores = []
    for r in run["results"]:
        messages = [ChatMessage(**m) for m in cases[r["id"]]["messages"]]
        score, reason, _ = await judge_one(llm, messages, r["lead"]["summary"])
        scores.append(score)
        print(f"| {r['id']} | {score} | {reason} |")
    return sum(scores) / (len(scores) or 1)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--results", type=Path)
    parser.add_argument("--provider", default=settings.provider_order()[0])
    args = parser.parse_args()
    llm = build_client(args.provider)
    if args.results:
        print(f"Average summary grade: {asyncio.run(grade_run(llm, args.results)):.2f} / 5")
    else:
        a = asyncio.run(calibrate(llm))
        print(f"\nJudge vs human: {a['exact']:.0%} exact, {a['within_one']:.0%} within one point "
              f"(mean difference {a['mean_abs_diff']:.2f}) over {a['cases']} summaries")


if __name__ == "__main__":
    main()

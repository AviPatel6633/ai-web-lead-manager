"""Step 3.1: does the same prompt give the same reply? (needs a real LLM_API_KEY)

Sends one question N times at temperature 0 and at temperature 1 and prints a
Markdown table: how many distinct replies came back, and the shortest/longest.

    cd services/ai
    python -m experiments.sampling --runs 10
"""

import argparse
import asyncio

import anthropic

from app.config import settings
from app.prompts import SYSTEM_PROMPT

QUESTION = "Hi, I run a small bakery and want a website. What do you need to know?"


async def run(temperature: float, runs: int, model: str) -> list[str]:
    client = anthropic.AsyncAnthropic(api_key=settings.llm_api_key)
    replies = []
    for _ in range(runs):
        r = await client.messages.create(
            model=model,
            max_tokens=200,
            temperature=temperature,
            system=SYSTEM_PROMPT,
            messages=[{"role": "user", "content": QUESTION}],
        )
        replies.append("".join(b.text for b in r.content if b.type == "text").strip())
    return replies


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--runs", type=int, default=10)
    parser.add_argument("--model", default=settings.llm_model)
    args = parser.parse_args()
    if not settings.llm_api_key:
        raise SystemExit("Set LLM_API_KEY in services/ai/.env first.")
    print("| temperature | runs | distinct replies | shortest | longest |\n|---|---|---|---|---|")
    for t in (0.0, 1.0):
        replies = asyncio.run(run(t, args.runs, args.model))
        lengths = [len(r) for r in replies]
        print(f"| {t} | {args.runs} | {len(set(replies))} | {min(lengths)} chars | {max(lengths)} chars |")


if __name__ == "__main__":
    main()

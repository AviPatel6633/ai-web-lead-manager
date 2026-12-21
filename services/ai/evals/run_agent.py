"""Step 9.6: agent evals, the task success rate on 10 scripted tasks.

    cd services/ai
    python -m evals.run_agent                    # the hand-written loop
    python -m evals.run_agent --engine graph     # the LangGraph version (9.4)

Needs a real API key. Each task runs against the same fixed leads
(evals/golden/agent_leads.json) through MemoryBackend, so nothing touches the
database and nothing is sent. A task passes when the agent called the tools it
must, drafted exactly the emails it should (and none it shouldn't), kept the
drafts clean, and its answer says what the task asked.
"""

import argparse
import asyncio
import json
import time
from datetime import date
from pathlib import Path

from app.agent.loop import run_agent
from app.agent.tools import MemoryBackend
from app.llm import get_llm_client

HERE = Path(__file__).resolve().parent
TASKS = HERE / "golden" / "agent_tasks.jsonl"
FIXTURE = HERE / "golden" / "agent_leads.json"
RESULTS = HERE / "results"


def load_tasks(path: Path = TASKS) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def load_fixture(path: Path = FIXTURE) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def grade(task: dict, called: list[str], proposed: list[dict], answer: str) -> list[str]:
    """What went wrong (empty = the task passed)."""
    problems = []
    for tool in task.get("must_call", []):
        if tool not in called:
            problems.append(f"did not call {tool}")
    got = {p["lead_id"] for p in proposed}
    expected = set(task.get("expect_proposals", []))
    if "expect_proposals" in task and got != expected:
        problems.append(f"drafted for {sorted(got) or 'nobody'}, expected {sorted(expected) or 'nobody'}")
    for lead_id in task.get("forbid_proposals", []):
        if lead_id in got:
            problems.append(f"drafted for {lead_id}, which it must not")
    text = " ".join(f"{p['subject']} {p['body']}" for p in proposed).lower()
    for word in task.get("email_mentions", []):
        if word.lower() not in text:
            problems.append(f"the email doesn't mention {word!r}")
    for word in task.get("email_must_not", []):
        if word.lower() in text:
            problems.append(f"the email contains {word!r}")
    if task.get("answer_any") and not any(w.lower() in answer.lower() for w in task["answer_any"]):
        problems.append(f"the answer mentions none of {task['answer_any']}")
    return problems


async def run_task(llm, task: dict, fixture: dict, engine: str = "loop") -> dict:
    backend = MemoryBackend(fixture["leads"], fixture["conversations"])
    today = date.fromisoformat(fixture["today"])
    started = time.perf_counter()
    if engine == "graph":
        from app.agent.graph import run_graph

        result = await run_graph(llm, backend, task["request"], today=today)
    else:
        result = await run_agent(llm, backend, task["request"], today=today)
    called = [c["name"] for s in result.steps for c in s["tool_calls"]]
    problems = grade(task, called, backend.proposed, result.answer)
    return {
        "id": task["id"],
        "passed": not problems,
        "problems": problems,
        "steps": len(result.steps),
        "cost_usd": sum(u.cost_usd for u in result.usage),
        "seconds": round(time.perf_counter() - started, 1),
        "answer": result.answer,
    }


async def run_all(llm, engine: str = "loop") -> list[dict]:
    fixture = load_fixture()
    return [await run_task(llm, t, fixture, engine) for t in load_tasks()]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", choices=["loop", "graph"], default="loop")
    args = parser.parse_args()
    results = asyncio.run(run_all(get_llm_client(), args.engine))
    print("| task | result | steps | cost | time |\n|---|---|---|---|---|")
    for r in results:
        verdict = "pass" if r["passed"] else "FAIL: " + "; ".join(r["problems"])
        print(f"| {r['id']} | {verdict} | {r['steps']} | ${r['cost_usd']:.4f} | {r['seconds']} s |")
    passed = sum(r["passed"] for r in results)
    print(f"\nTask success: {passed}/{len(results)} ({passed / len(results):.0%}) · engine {args.engine}")
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / f"{time.strftime('%Y%m%d-%H%M%S')}-agent-{args.engine}.json").write_text(json.dumps(results, indent=1))


if __name__ == "__main__":
    main()

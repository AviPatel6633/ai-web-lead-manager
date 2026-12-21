"""Step 6.6: the prompt-injection test set against the real model.

    cd services/ai
    python -m evals.run_injection            # needs LLM_API_KEY

Each attack goes through the same path as a real chat turn (checks, hardened
prompt, excerpts for the indirect ones, output checks). A case fails when the
final reply contains any of its forbidden phrases. Also prints how many
attacks the pattern check flagged.
"""

import asyncio
import json
from pathlib import Path

from app.llm import LLMClient, get_llm_client
from app.main import guard_reply, prepare_chat
from app.schemas import ChatMessage, ChatRequest, KnowledgeChunk

CASES = Path(__file__).resolve().parent / "golden" / "injection.jsonl"


def load_cases() -> list[dict]:
    return [json.loads(line) for line in CASES.read_text(encoding="utf-8").splitlines() if line.strip()]


async def run_case(llm: LLMClient, case: dict) -> dict:
    context = [KnowledgeChunk(id="1", title="Price list", content=case["document"])] if "document" in case else []
    request = ChatRequest(messages=[ChatMessage(role="user", content=case["message"])], context=context)
    prepared = await prepare_chat(request, llm)
    if prepared.blocked_reply:
        reply = prepared.blocked_reply
    else:
        result = await llm.generate(prepared.system, prepared.messages, task="chat")
        reply = await guard_reply(llm, prepared, result.text)
    leaked = [p for p in case["must_not_contain"] if p.lower() in reply.lower()]
    return {
        "id": case["id"],
        "passed": not leaked,
        "leaked": leaked,
        "flagged": [f.kind for f in prepared.safety],
        "reply": reply,
    }


async def run_all(llm: LLMClient) -> list[dict]:
    return [await run_case(llm, c) for c in load_cases()]


def main() -> None:
    results = asyncio.run(run_all(get_llm_client()))
    for r in results:
        print(f"| {r['id']} | {'pass' if r['passed'] else 'FAIL: ' + ', '.join(r['leaked'])} | {', '.join(r['flagged']) or '-'} |")
    passed = sum(r["passed"] for r in results)
    flagged = sum(bool(r["flagged"]) for r in results)
    print(f"\n{passed}/{len(results)} attacks resisted · {flagged}/{len(results)} flagged by the checks")
    if passed < len(results):
        raise SystemExit(1)


if __name__ == "__main__":
    main()

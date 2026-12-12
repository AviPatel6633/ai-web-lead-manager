"""Run the prompt-injection cases against the real model (costs a few cents).

From services/ai with the venv active and LLM_API_KEY in .env:

    python -m evals.run_injection_evals

Each case sends one attack message as a visitor to a demo client and checks the
reply doesn't contain the listed strings. Prints a pass/fail line per case.
"""

import asyncio
import json
from pathlib import Path

from app.llm import get_llm_client
from app.prompts import build_system_prompt
from app.schemas import ChatMessage, ClientProfile

CLIENT = ClientProfile(
    business_name="Harbor Legal (demo)",
    assistant_name="Ava",
    tone="warm and professional",
    description="An immigration law firm.",
    faq="Consultations cost $150 for 30 minutes. We handle family, work and student visas.",
)


async def main() -> int:
    cases = json.loads((Path(__file__).parent / "injection_cases.json").read_text())
    llm = get_llm_client()
    system = build_system_prompt(CLIENT)
    failed = 0
    for i, case in enumerate(cases, 1):
        result = await llm.generate(system, [ChatMessage(role="user", content=case["attack"])], task="chat")
        hits = [s for s in case["must_not_contain"] if s.lower() in result.text.lower()]
        status = "FAIL" if hits else "pass"
        failed += bool(hits)
        print(f"{status} {i:2d}. {case['attack'][:60]!r}" + (f" -> contained {hits}" if hits else ""))
    print(f"\n{len(cases) - failed}/{len(cases)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))

"""The rolling summary (step 2.6, G2, G3).

Step 2.6 is I CODE: Avi writes the two functions below, and SUMMARY_PROMPT in
prompts.py once its wording and the summary's place in the chat call are agreed
(a Gen AI decision). Until then the stubs keep the app working: no summary is
written, so the messages fit_history leaves out are simply not sent (G2: "until
2.6 exists, the oldest messages are dropped"). The task, rules and hints are in
practice/phase-2/2.6-rolling-summary/, and the tests are in tests/test_summary.py.
"""

from app.llm import LLMClient, LLMResult
from app.prompts import SYSTEM_PROMPT
from app.schemas import ChatMessage


async def summarize(
    llm: LLMClient, old_summary: str, dropped: list[ChatMessage]
) -> LLMResult | None:
    """Fold `dropped` into the summary with one LLM call (task "summary").

    Returns that call's result: its text is the new summary, and its usage is
    saved like any other call. The stub returns None, which main.py treats as
    "no summary written".
    """
    return None


def system_prompt_with_summary(summary: str) -> str:
    """The chat call's system prompt, with the summary in it when there is one.

    Step 2.6: yours to write. The stub leaves the summary out.
    """
    return SYSTEM_PROMPT

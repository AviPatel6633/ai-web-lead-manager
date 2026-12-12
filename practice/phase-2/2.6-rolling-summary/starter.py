"""Step 2.6 practice: the rolling summary.

Plain Python 3.10 or newer, nothing to install, no other file needed:

    python starter.py

Write SUMMARY_PROMPT and the two functions marked "Your code", run the file,
read the results. The rules are in README.md next to this file. The LLM here
is a fake that records what you send, so it costs nothing and needs no key.
When everything passes, copy your code into services/ai/app/summary.py and
SUMMARY_PROMPT into services/ai/app/prompts.py on your PC.
"""

import asyncio
from dataclasses import dataclass


@dataclass
class ChatMessage:
    role: str  # "user" (the visitor) or "assistant" (the bot)
    content: str
    tokens: int | None = None


@dataclass
class LLMUsage:
    task: str
    model: str
    input_tokens: int
    output_tokens: int
    cost_usd: float
    latency_ms: int


@dataclass
class LLMResult:
    text: str
    usage: LLMUsage


# The chat's system prompt, as in services/ai/app/prompts.py.
SYSTEM_PROMPT = """\
You are a friendly assistant on a company website. You help visitors with \
their questions and learn enough about them for the sales team to follow up.

Over the conversation, find out:
- what they need or what problem they want to solve
- their budget range
- their timeline
- their name and the best way to contact them

Ask one question at a time and keep replies to two or three sentences, \
because visitors read them in a small chat window. Answer the visitor's own \
questions before asking yours. Don't make up prices, features or promises; \
if you don't know something, say a team member will follow up. If a visitor \
doesn't want to share something, accept that and move on.
"""


# ---------------------------------------------------------------- Your code

SUMMARY_PROMPT = ""


async def summarize(llm, old_summary: str, dropped: list[ChatMessage]) -> LLMResult | None:
    """One call with task "summary"; returns its result (the text is the new summary)."""
    raise NotImplementedError


def system_prompt_with_summary(summary: str) -> str:
    """SYSTEM_PROMPT alone when there is no summary; otherwise with the summary added."""
    raise NotImplementedError


# ------------------------------------------- The checks (no need to change)

NEW_SUMMARY = "Visitor: Asha. Needs a shop website, budget about 2 lakh, wants it by March."


class FakeLLM:
    """Records every call and answers like Claude would, for free."""

    def __init__(self):
        self.calls = []

    async def generate(self, system, messages, task, max_tokens=None):
        self.calls.append({"system": system, "messages": messages, "task": task, "max_tokens": max_tokens})
        usage = LLMUsage(task, "claude-haiku-5-5", 500, 60, 0.00008, 700)
        return LLMResult(NEW_SUMMARY if task == "summary" else "Great, noted.", usage)


DROPPED = [
    ChatMessage("user", "I need an online shop"),
    ChatMessage("assistant", "What's your budget?"),
    ChatMessage("user", "About 2 lakh"),
]


def everything_sent(call):
    return call["system"] + "\n" + "\n".join(m.content for m in call["messages"])


def expect(ok, what):
    if not ok:
        raise AssertionError(what)


def check_one_summary_call():
    llm = FakeLLM()
    result = asyncio.run(summarize(llm, "", DROPPED))
    expect([c["task"] for c in llm.calls] == ["summary"], f"expected one call with task 'summary', got {[c['task'] for c in llm.calls]}")
    expect(result is not None and result.text == NEW_SUMMARY, "return the LLM call's result")
    expect(result.usage.task == "summary", "the result's usage should be the summary call's")


def check_sends_everything():
    llm = FakeLLM()
    asyncio.run(summarize(llm, "Visitor is called Asha.", DROPPED))
    sent = everything_sent(llm.calls[0])
    for text in ["Visitor is called Asha.", *(m.content for m in DROPPED)]:
        expect(text in sent, f"{text!r} was not sent")


def check_starts_with_visitor():
    llm = FakeLLM()
    asyncio.run(summarize(llm, "", DROPPED))
    messages = llm.calls[0]["messages"]
    expect(len(messages) > 0 and messages[0].role == "user", "the messages must start with a 'user' message")


def check_caps_length():
    llm = FakeLLM()
    asyncio.run(summarize(llm, "", DROPPED))
    max_tokens = llm.calls[0]["max_tokens"]
    expect(max_tokens is not None and 300 <= max_tokens <= 500, f"max_tokens should be 300-500, got {max_tokens}")


def check_prompt_keeps_lead_facts():
    missing = [w for w in ["need", "budget", "timeline", "name", "contact"] if w not in SUMMARY_PROMPT.lower()]
    expect(not missing, f"SUMMARY_PROMPT doesn't mention: {', '.join(missing)}")


def check_prompt_has_a_length_limit():
    expect(any(ch.isdigit() for ch in SUMMARY_PROMPT), "say how long the summary may be, with a number")


def check_no_summary_plain_prompt():
    expect(system_prompt_with_summary("") == SYSTEM_PROMPT, "with no summary, return SYSTEM_PROMPT unchanged")


def check_summary_added():
    prompt = system_prompt_with_summary(NEW_SUMMARY)
    expect(prompt.startswith(SYSTEM_PROMPT), "SYSTEM_PROMPT should come first")
    expect(NEW_SUMMARY in prompt, "the summary should be in the prompt")


CHECKS = [
    ("summarize makes one 'summary' call and returns it", check_one_summary_call),
    ("summarize sends the old summary and every dropped message", check_sends_everything),
    ("summarize's messages start with the visitor", check_starts_with_visitor),
    ("the summary call caps its length", check_caps_length),
    ("SUMMARY_PROMPT keeps the lead facts", check_prompt_keeps_lead_facts),
    ("SUMMARY_PROMPT gives a length limit (extra: not in the repo tests)", check_prompt_has_a_length_limit),
    ("no summary: the plain system prompt", check_no_summary_plain_prompt),
    ("a summary is added after the system prompt", check_summary_added),
]

if __name__ == "__main__":
    passed = 0
    for name, check in CHECKS:
        try:
            check()
        except NotImplementedError:
            print(f"FAIL  {name}: not written yet")
        except Exception as exc:  # show every kind of mistake, then carry on
            print(f"FAIL  {name}: {type(exc).__name__}: {exc}")
        else:
            print(f"PASS  {name}")
            passed += 1
    print(f"\n{passed} of {len(CHECKS)} checks pass.")

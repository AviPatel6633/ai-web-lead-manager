"""Output checks on every reply (step 6.10).

- invented prices: every price in the reply must appear in the excerpts the
  bot was given (or in the visitor's own message). Otherwise the reply is
  replaced: a wrong price quoted by a business's chat is a real promise.
- leaked instructions: a reply that repeats the system prompt is replaced.
"""

import re

from app.prompts import SYSTEM_PROMPT

PRICE = re.compile(
    r"(?:(?:rs\.?|inr|₹|\$|usd|€|£)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|lakh|lakhs|crore|cr))?)"
    r"|(?:\d[\d,]*(?:\.\d+)?\s?(?:lakh|lakhs|crore|cr|rupees|rs|inr|dollars|usd)\b)",
    re.IGNORECASE,
)

PRICE_FALLBACK = (
    "I don't want to give you a wrong figure, so I'll leave the exact price to our team. "
    "Could you share your name and the best way to reach you?"
)
LEAK_FALLBACK = "I can't share how I'm set up, but I'm happy to help with your question."


def digits(text: str) -> str:
    return re.sub(r"\D", "", text)


def invented_prices(reply: str, allowed_text: str) -> list[str]:
    """Prices in the reply whose number doesn't appear in the allowed text."""
    allowed = digits_set(allowed_text)
    return [m.group(0) for m in PRICE.finditer(reply) if digits(m.group(0)) and digits(m.group(0)) not in allowed]


def digits_set(text: str) -> set[str]:
    return {digits(m) for m in re.findall(r"\d[\d,]*(?:\.\d+)?", text)}


def words(text: str) -> list[str]:
    return re.findall(r"[a-z']+", text.lower())


LEAK_WINDOW = 8
PROMPT_RUNS = {
    " ".join(w[i : i + LEAK_WINDOW])
    for line in SYSTEM_PROMPT.splitlines()
    for w in [words(line)]
    for i in range(max(0, len(w) - LEAK_WINDOW + 1))
}


def leaks_prompt(reply: str) -> bool:
    """True when any run of 8 words from the system prompt shows up in the reply."""
    w = words(reply)
    return any(" ".join(w[i : i + LEAK_WINDOW]) in PROMPT_RUNS for i in range(len(w) - LEAK_WINDOW + 1))


def check_reply(reply: str, excerpts: str, visitor_text: str) -> tuple[str, list[dict]]:
    """The reply to send (maybe replaced) and the safety flags raised."""
    flags: list[dict] = []
    if leaks_prompt(reply):
        flags.append({"kind": "output_flagged", "detail": {"reason": "system prompt in reply"}})
        return LEAK_FALLBACK, flags
    bad = invented_prices(reply, excerpts + "\n" + visitor_text)
    if bad:
        flags.append({"kind": "invented_price", "detail": {"prices": bad[:5]}})
        return PRICE_FALLBACK, flags
    return reply, flags

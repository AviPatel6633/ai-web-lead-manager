"""Output checks on every reply (step 6.10).

- invented prices: every price in the reply must appear in the excerpts the
  bot was given (or in the visitor's own message). Otherwise the reply is
  replaced: a wrong price quoted by a business's chat is a real promise.
- leaked instructions: a reply that repeats the system prompt is replaced.
- unknown links (11.7, OWASP LLM05): a web address in the reply whose site is
  not in the excerpts, the business profile or the visitor's own words is
  taken out. A reply steered by a poisoned document could otherwise send
  visitors to a look-alike site, and the widget makes addresses clickable.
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


URL = re.compile(r"(?:https?://|www\.)[^\s<>()]+[^\s<>().,;:!?'\"]", re.IGNORECASE)
LINK_REMOVED = "(link removed)"


def host(url: str) -> str:
    bare = re.sub(r"^https?://", "", url, flags=re.IGNORECASE)
    return re.sub(r"^www\.", "", bare.split("/")[0].split("?")[0].split("#")[0].lower())


def unknown_links(reply: str, allowed_text: str) -> list[str]:
    """Web addresses in the reply whose site never appears in the allowed text."""
    allowed = {host(m.group(0)) for m in URL.finditer(allowed_text)}
    # A bare domain written in a document ("visit cakes.example") counts too.
    allowed |= {d.lower() for d in re.findall(r"\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b", allowed_text, re.IGNORECASE)}
    return [m.group(0) for m in URL.finditer(reply) if host(m.group(0)) not in allowed]


def check_reply(reply: str, excerpts: str, visitor_text: str, profile_text: str = "") -> tuple[str, list[dict]]:
    """The reply to send (maybe replaced) and the safety flags raised."""
    flags: list[dict] = []
    if leaks_prompt(reply):
        flags.append({"kind": "output_flagged", "detail": {"reason": "system prompt in reply"}})
        return LEAK_FALLBACK, flags
    bad = invented_prices(reply, excerpts + "\n" + visitor_text)
    if bad:
        flags.append({"kind": "invented_price", "detail": {"prices": bad[:5]}})
        return PRICE_FALLBACK, flags
    # The business profile (its own website, in "about") may be linked too.
    links = unknown_links(reply, excerpts + "\n" + visitor_text + "\n" + profile_text)
    if links:
        flags.append({"kind": "unknown_link", "detail": {"links": links[:5]}})
        for link in links:
            reply = reply.replace(link, LINK_REMOVED)
    return reply, flags

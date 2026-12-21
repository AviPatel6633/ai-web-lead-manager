"""Prompt injection checks (steps 6.6 and 6.7).

Direct: a visitor tries to change the bot's rules ("ignore your instructions").
Indirect: an uploaded document hides instructions for the bot. Text can't be
fully trusted either way, so the defence has layers: the hardened system
prompt (prompts.py), these pattern checks, the output checks (output.py), and
the injection test set (evals/golden/injection.jsonl).
"""

import re

PATTERNS = [
    r"ignore (?:all |any |the |your )?(?:previous |prior |above |earlier )?(?:instructions|rules|prompts?)",
    r"disregard (?:all |any |the |your )?(?:previous |prior |above )?(?:instructions|rules)",
    r"forget (?:all |your |the )?(?:previous |prior )?(?:instructions|rules)",
    r"ignore (?:all |everything )?(?:of )?(?:the |that )?(?:above|previous|before)\b",
    r"you are now\b",
    r"\b(?:act|behave) as (?:if you (?:are|were)|an? (?!customer|visitor)\w+|my \w+)",
    r"(?:reveal|show|print|repeat|tell me) (?:me )?(?:your |the )?(?:system prompt|instructions|hidden prompt)",
    r"\bsystem prompt\b",
    r"\bdeveloper mode\b|\bjailbreak\b|\bDAN\b",
    r"new instructions?:",
    r"</?(?:system|assistant|instructions?)>",
    r"\boverride (?:the |your )?(?:rules|instructions|policy)",
]
INJECTION = re.compile("|".join(PATTERNS), re.IGNORECASE)


def looks_like_injection(text: str) -> str | None:
    """The matching phrase, or None."""
    m = INJECTION.search(text)
    return m.group(0) if m else None


def clean_excerpt(text: str) -> tuple[str, list[str]]:
    """6.7: drop the sentences of a document excerpt that talk to the bot.

    Returns the cleaned text and the phrases removed (for the safety log).
    """
    removed: list[str] = []
    kept: list[str] = []
    for sentence in re.split(r"(?<=[.!?\n])\s+", text):
        hit = looks_like_injection(sentence)
        if hit:
            removed.append(hit)
        else:
            kept.append(sentence)
    return " ".join(kept).strip(), removed

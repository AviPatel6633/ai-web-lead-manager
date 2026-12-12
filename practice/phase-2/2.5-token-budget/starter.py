"""Step 2.5 practice: fit the chat history into a token budget.

Plain Python 3.10 or newer, nothing to install, no other file needed:

    python starter.py

Write the three functions marked "Your code", run the file, read the results.
The rules are in README.md next to this file. When everything passes, copy
your three functions into services/ai/app/history.py on your PC. The real
ChatMessage there is a pydantic model with the same three fields, so the same
code works.
"""

from dataclasses import dataclass


@dataclass
class ChatMessage:
    role: str  # "user" (the visitor) or "assistant" (the bot)
    content: str
    tokens: int | None = None  # saved by apps/api (G4); None means "estimate it"


@dataclass
class FittedHistory:
    kept: list[ChatMessage]  # newest messages that fit, oldest first
    dropped: list[ChatMessage]  # older messages left out, oldest first


# ---------------------------------------------------------------- Your code


def estimate_tokens(text: str) -> int:
    """Characters / 4, rounded up. "" is 0."""
    raise NotImplementedError


def message_tokens(message: ChatMessage) -> int:
    """The saved count, or the estimate when there is none."""
    raise NotImplementedError


def fit_history(summary: str, messages: list[ChatMessage], budget: int) -> FittedHistory:
    """Keep the newest messages that fit in the budget, together with the summary."""
    raise NotImplementedError


# ------------------------------------------- The checks (no need to change)


def turns(*sizes, contents=None):
    """Messages taking turns user, assistant, user... with these token counts."""
    return [
        ChatMessage(
            role="user" if i % 2 == 0 else "assistant",
            content=contents[i] if contents else f"message {i}",
            tokens=size,
        )
        for i, size in enumerate(sizes)
    ]


def numbers(messages):
    return [int(m.content.split()[-1]) for m in messages]


def expect(actual, expected, what):
    if actual != expected:
        raise AssertionError(f"{what}: expected {expected!r}, got {actual!r}")


def check_estimate():
    for text, tokens in [("", 0), ("abcd", 1), ("abcde", 2), ("Hello there", 3), ("x" * 400, 100)]:
        expect(estimate_tokens(text), tokens, f"estimate_tokens({text[:12]!r})")


def check_saved_count():
    expect(message_tokens(ChatMessage("assistant", "x" * 100, tokens=7)), 7, "saved count 7")


def check_no_saved_count():
    expect(message_tokens(ChatMessage("user", "x" * 100)), 25, "no saved count, 100 characters")


def check_saved_zero():
    expect(message_tokens(ChatMessage("assistant", "x" * 100, tokens=0)), 0, "saved count 0")


def check_everything_fits():
    messages = turns(100, 100, 100)
    fitted = fit_history("", messages, 4000)
    expect(numbers(fitted.kept), [0, 1, 2], "kept")
    expect(fitted.dropped, [], "dropped")


def check_exactly_on_budget():
    expect(numbers(fit_history("", turns(100, 100, 100), 300).kept), [0, 1, 2], "kept")


def check_drops_oldest():
    fitted = fit_history("", turns(100, 100, 100, 100, 100), 300)
    expect(numbers(fitted.kept), [2, 3, 4], "kept")
    expect(numbers(fitted.dropped), [0, 1], "dropped")


def check_dropped_plus_kept():
    messages = turns(50, 80, 120, 30, 200, 10, 90)
    fitted = fit_history("", messages, 333)
    expect(fitted.dropped + fitted.kept, messages, "dropped + kept")


def check_summary_counts():
    fitted = fit_history("x" * 400, turns(100, 100, 100, 100, 100), 300)
    expect(numbers(fitted.kept), [4], "kept")


def check_starts_with_visitor():
    fitted = fit_history("", turns(100, 100, 100, 100, 100), 450)
    expect(numbers(fitted.kept), [2, 3, 4], "kept")


def check_newest_always_kept():
    fitted = fit_history("", turns(10, 10, 5000), 4000)
    expect(numbers(fitted.kept), [2], "kept")
    expect(numbers(fitted.dropped), [0, 1], "dropped")


def check_no_skipping():
    fitted = fit_history("", turns(1, 500, 1, 1, 1), 100)
    expect(numbers(fitted.kept), [2, 3, 4], "kept")
    expect(numbers(fitted.dropped), [0, 1], "dropped")


def check_estimates_missing_counts():
    messages = turns(None, None, None, contents=["x" * 400 + " 0", "x" * 400 + " 1", "x" * 400 + " 2"])
    expect(len(fit_history("", messages, 250).kept), 1, "number of kept messages")


def check_input_unchanged():
    messages = turns(100, 100, 100, 100, 100)
    before = list(messages)
    fit_history("", messages, 300)
    expect(messages, before, "the list you were given")


CHECKS = [
    ("estimate_tokens rounds up", check_estimate),
    ("message_tokens uses the saved count", check_saved_count),
    ("message_tokens estimates a missing count", check_no_saved_count),
    ("message_tokens keeps a saved 0", check_saved_zero),
    ("keeps everything when it fits", check_everything_fits),
    ("exactly on the budget still fits", check_exactly_on_budget),
    ("drops the oldest first", check_drops_oldest),
    ("dropped + kept is the original list", check_dropped_plus_kept),
    ("the summary counts towards the budget", check_summary_counts),
    ("kept starts with a visitor message", check_starts_with_visitor),
    ("always keeps the newest message", check_newest_always_kept),
    ("never skips a message that doesn't fit", check_no_skipping),
    ("estimates messages with no saved count", check_estimates_missing_counts),
    ("doesn't change the list it was given", check_input_unchanged),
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

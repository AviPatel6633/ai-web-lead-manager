"""Keeping the history inside the token budget (step 2.5, D7, G1, G4).

Step 2.5 is I CODE: Avi writes the three functions below. Until then the stubs
keep the app working: nothing is dropped. The task, rules and hints are in
practice/phase-2/2.5-token-budget/, and the tests are in tests/test_history.py.
"""

from dataclasses import dataclass

from app.schemas import ChatMessage


@dataclass(frozen=True)
class FittedHistory:
    """The request's messages split in two, both oldest first.

    `dropped + kept` is always the original list, in the same order.
    """

    kept: list[ChatMessage]  # the newest messages that fit: sent to the LLM word for word
    dropped: list[ChatMessage]  # the older ones that didn't: 2.6 folds them into the summary


def estimate_tokens(text: str) -> int:
    """G4's estimate for text with no saved count: characters / 4, rounded up."""
    raise NotImplementedError("Step 2.5: yours to write")


def message_tokens(message: ChatMessage) -> int:
    """A message's size: the count apps/api saved, or the estimate if there is none."""
    raise NotImplementedError("Step 2.5: yours to write")


def fit_history(summary: str, messages: list[ChatMessage], budget: int) -> FittedHistory:
    """Keep the newest messages that fit in `budget` tokens, together with the summary.

    Step 2.5: yours to write. The stub keeps everything.
    """
    return FittedHistory(kept=list(messages), dropped=[])

"""Keeping the history inside the token budget (step 2.5, D7, G1, G4).

Walk back from the newest message, adding sizes until the next message would
go over the budget (the summary counts too). The newest message is always
kept, the kept part always starts with a visitor message, and nothing older
than a message that didn't fit is kept (no holes). Tests: tests/test_history.py.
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
    return -(-len(text) // 4)


def message_tokens(message: ChatMessage) -> int:
    """A message's size: the count apps/api saved, or the estimate if there is none."""
    if message.tokens is not None:
        return message.tokens
    return estimate_tokens(message.content)


def fit_history(summary: str, messages: list[ChatMessage], budget: int) -> FittedHistory:
    """Keep the newest messages that fit in `budget` tokens, together with the summary."""
    if not messages:
        return FittedHistory(kept=[], dropped=[])
    used = estimate_tokens(summary)
    start = len(messages) - 1  # the newest message is always kept
    used += message_tokens(messages[start])
    while start > 0:
        size = message_tokens(messages[start - 1])
        if used + size > budget:
            break
        used += size
        start -= 1
    # The chat call must start with the visitor: move forward past replies.
    while start < len(messages) - 1 and messages[start].role != "user":
        start += 1
    return FittedHistory(kept=list(messages[start:]), dropped=list(messages[:start]))

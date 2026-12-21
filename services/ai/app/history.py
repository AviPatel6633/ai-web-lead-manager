"""Keeping the history inside the token budget (step 2.5, D7, G1, G4).

The chat call gets the rolling summary plus the newest messages that fit in
HISTORY_TOKEN_BUDGET tokens. Older messages are returned as `dropped`, and
step 2.6 folds them into the summary.
"""

import math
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
    return math.ceil(len(text) / 4)


def message_tokens(message: ChatMessage) -> int:
    """A message's size: the count apps/api saved, or the estimate if there is none."""
    if message.tokens is not None:  # 0 is a real count, so no `or` here
        return message.tokens
    return estimate_tokens(message.content)


def fit_history(summary: str, messages: list[ChatMessage], budget: int) -> FittedHistory:
    """Keep the newest messages that fit in `budget` tokens, together with the summary.

    Rules:
    - Walk from the newest message back and stop at the first one that doesn't
      fit. Never skip a big message to keep older ones (that would leave a gap).
    - The newest message is always kept, even if it alone is over the budget.
    - The kept part starts with a visitor message, because the LLM API wants
      the first message to be from the user.
    """
    if not messages:
        return FittedHistory(kept=[], dropped=[])

    remaining = budget - estimate_tokens(summary)
    start = len(messages) - 1  # index of the oldest kept message
    remaining -= message_tokens(messages[start])

    while start > 0:
        size = message_tokens(messages[start - 1])
        if size > remaining:
            break
        remaining -= size
        start -= 1

    # Move forward until the kept part starts with the visitor. The newest
    # message is a visitor message (ChatRequest checks it), so this stops.
    while messages[start].role != "user" and start < len(messages) - 1:
        start += 1

    return FittedHistory(kept=list(messages[start:]), dropped=list(messages[:start]))

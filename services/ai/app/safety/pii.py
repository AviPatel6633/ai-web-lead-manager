"""PII redaction before anything is logged (step 6.9).

Messages are stored in the database on purpose (sales needs them), but log
lines are copied to more places (terminals, log services, error trackers), so
emails, phone numbers and card-like numbers are masked there.
"""

import logging
import re

EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
# 10+ digits with optional +, spaces, dashes or brackets: phones and card numbers.
LONG_NUMBER = re.compile(r"(?<![\w])\+?\d[\d\s().-]{8,}\d(?![\w])")
AADHAAR_PAN = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")


def redact(text: str) -> str:
    text = EMAIL.sub("[email]", text)
    text = AADHAAR_PAN.sub("[id]", text)
    return LONG_NUMBER.sub(lambda m: "[number]" if sum(c.isdigit() for c in m.group()) >= 10 else m.group(), text)


class RedactingFilter(logging.Filter):
    """Masks PII in every log record's final message."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            message = record.getMessage()
        except Exception:  # a bad format string: leave it to logging to report
            return True
        record.msg, record.args = redact(message), ()
        return True


def install() -> None:
    """Attach the filter to every handler of the root logger (and uvicorn's)."""
    f = RedactingFilter()
    for name in ("", "uvicorn", "uvicorn.error", "uvicorn.access"):
        for handler in logging.getLogger(name).handlers:
            if not any(isinstance(x, RedactingFilter) for x in handler.filters):
                handler.addFilter(f)

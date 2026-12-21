"""How an extracted lead is compared with the golden answer (step 4.8)."""

import re

from app.schemas import Lead

FIELDS = ("name", "company", "email", "phone", "need", "budget", "timeline")


def norm(text: str | None) -> str:
    return re.sub(r"[^\w@.+$]+", " ", (text or "").lower()).strip()


def digits(text: str | None) -> str:
    return re.sub(r"\D", "", text or "")


def field_result(field: str, expected, got: str | None) -> str:
    """'correct', 'wrong', 'missed' (expected but empty) or 'invented' (filled but not said)."""
    if field == "need":
        keywords = expected or []
        if not keywords:
            return "correct" if got is None else "invented"
        if got is None:
            return "missed"
        return "correct" if any(k.lower() in got.lower() for k in keywords) else "wrong"
    if expected is None:
        return "correct" if got is None else "invented"
    if got is None:
        return "missed"
    if field == "email":
        return "correct" if got.strip().lower() == expected.lower() else "wrong"
    if field == "phone":
        e, g = digits(expected), digits(got)
        return "correct" if e and (e in g or g in e) else "wrong"
    e, g = norm(expected), norm(got)
    return "correct" if e and (e in g or g in e) else "wrong"


def grade(case: dict, lead: Lead) -> dict:
    exp = case["expected"]
    fields = {
        f: field_result(f, exp.get("need_keywords") if f == "need" else exp.get(f), getattr(lead, f))
        for f in FIELDS
    }
    lo, hi = case["score_range"]
    return {
        "id": case["id"],
        "fields": fields,
        "score": lead.score,
        "score_in_range": lo <= lead.score <= hi,
        "intent_ok": lead.intent in case["intent"],
    }


def summarize(results: list[dict]) -> dict:
    """Totals over every case: per-field accuracy, invented fields, score and intent rates."""
    n = len(results) or 1
    per_field = {
        f: sum(r["fields"][f] == "correct" for r in results) / n for f in FIELDS
    }
    return {
        "cases": len(results),
        "field_accuracy": sum(per_field.values()) / len(FIELDS),
        "per_field": per_field,
        "invented": sum(v == "invented" for r in results for v in r["fields"].values()),
        "score_in_range": sum(r["score_in_range"] for r in results) / n,
        "intent_accuracy": sum(r["intent_ok"] for r in results) / n,
    }

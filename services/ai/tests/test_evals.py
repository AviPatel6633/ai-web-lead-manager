"""The eval harness (4.7-4.9) with a fake LLM: the golden set is well formed, the
scoring is right, and a perfect extractor scores 100%."""

import asyncio
import json

import pytest

from app.llm import StructuredResult
from app.schemas import ChatMessage, LLMUsage
from evals.judge import agreement
from evals.run_extraction import THRESHOLDS, check, load_cases, run_provider
from evals.scoring import field_result

CASES = load_cases()


def test_the_golden_set_has_30_well_formed_chats():
    assert len(CASES) == 30
    assert len({c["id"] for c in CASES}) == 30
    for c in CASES:
        [ChatMessage(**m) for m in c["messages"]]
        assert c["messages"][0]["role"] == "user"
        lo, hi = c["score_range"]
        assert 0 <= lo <= hi <= 100
        assert set(c["intent"]) <= {"high", "medium", "low", "none"}


@pytest.mark.parametrize(
    ("field", "expected", "got", "result"),
    [
        ("name", "Dr. Rao", "Rao", "correct"),
        ("name", None, "Asha", "invented"),
        ("name", "Asha", None, "missed"),
        ("email", "a@b.co", "A@B.co", "correct"),
        ("email", "neha.homestay@gmial.com", "neha.homestay@gmail.com", "wrong"),
        ("phone", "+91 98450 67890", "9845067890", "correct"),
        ("budget", "2 lakh", "around 2 lakh", "correct"),
        ("need", ["shop", "store"], "An online store", "correct"),
        ("need", [], "Something", "invented"),
    ],
)
def test_field_results(field, expected, got, result):
    assert field_result(field, expected, got) == result


class OracleLLM:
    """Answers each golden chat with its expected fields, quoted from the visitor's words."""

    def __init__(self):
        self.by_text = {}
        for c in CASES:
            said = "\n".join(m["content"] for m in c["messages"] if m["role"] == "user")
            exp = c["expected"]
            answer = {f: exp.get(f) for f in ("name", "company", "email", "phone", "budget", "timeline")}
            need = next((k for k in exp["need_keywords"] if k.lower() in said.lower()), None)
            answer["need"] = need
            answer["quotes"] = {}
            for f, v in answer.items():
                if isinstance(v, str):
                    start = said.lower().find(v.lower())
                    answer["quotes"][f] = said[start:start + len(v)] if start >= 0 else v
            answer.update(intent=c["intent"][0], confidence=0.9)
            self.by_text[c["messages"][0]["content"]] = answer

    async def generate_structured(self, system, messages, tool, task, max_tokens=None):
        usage = LLMUsage(task=task, model="fake", input_tokens=1, output_tokens=1, cost_usd=0.0001, latency_ms=1)
        if task == "lead_summary":
            return StructuredResult({"summary": "s", "reasoning": "r"}, usage)
        for first, answer in self.by_text.items():
            if first in messages[0].content:
                return StructuredResult(answer, usage)
        raise AssertionError("unknown chat")


def test_a_perfect_extractor_passes_every_threshold():
    run = asyncio.run(run_provider(OracleLLM(), CASES))
    t = run["totals"]
    assert t["errors"] == []
    assert t["field_accuracy"] == 1.0
    assert t["invented"] == 0
    assert t["score_in_range"] == 1.0
    assert t["intent_accuracy"] == 1.0
    assert t["cost_usd"] == pytest.approx(30 * 2 * 0.0001)
    assert check(t, json.loads(THRESHOLDS.read_text())) == []


class EmptyLLM(OracleLLM):
    async def generate_structured(self, system, messages, tool, task, max_tokens=None):
        usage = LLMUsage(task=task, model="fake", input_tokens=1, output_tokens=1, cost_usd=0, latency_ms=1)
        if task == "lead_summary":
            return StructuredResult({"summary": "", "reasoning": ""}, usage)
        return StructuredResult({"intent": "none", "confidence": 0, "quotes": {}}, usage)


def test_an_extractor_that_finds_nothing_fails_the_check():
    t = asyncio.run(run_provider(EmptyLLM(), CASES))["totals"]
    assert t["field_accuracy"] < 0.85
    assert check(t, json.loads(THRESHOLDS.read_text()))


def test_judge_agreement():
    assert agreement([(5, 5), (4, 5), (2, 4)]) == {
        "cases": 3, "exact": pytest.approx(1 / 3), "within_one": pytest.approx(2 / 3), "mean_abs_diff": 1.0,
    }


# --- retrieval evals (5.10) ---

def test_the_retrieval_eval_runs_every_chunking_strategy_with_free_embeddings():
    from app.knowledge.chunking import STRATEGIES
    from app.knowledge.embeddings import FakeEmbedder
    from evals.run_retrieval import evaluate, load_questions

    assert len(load_questions()) == 20
    for strategy in STRATEGIES:
        r = asyncio.run(evaluate(strategy, FakeEmbedder(), k=5))
        assert r["chunks"] > 5
        assert r["recall@5"] >= 0.9  # word-matching alone finds these short FAQ answers
        assert 0 < r["mrr"] <= 1

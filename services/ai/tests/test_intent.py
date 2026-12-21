"""10.5 and 10.6: the intent classifiers and their eval runner."""

import asyncio
import json

import pytest

from app.intent import INTENTS, NaiveBayes, classify_with_llm, features, scores_report
from app.llm import build_client
from evals import run_intent


def test_naive_bayes_learns_and_saves(tmp_path):
    texts = ["how much does it cost", "what is the price", "my site is down", "site not loading help", "buy now pay", "start my order"]
    labels = ["pricing", "pricing", "support", "support", "buy", "buy"]
    model = NaiveBayes().train(texts, labels)
    assert model.predict("price of a website?") == "pricing"
    assert model.predict("help, my site is down again") == "support"
    model.save(tmp_path / "m.json")
    assert NaiveBayes.load(tmp_path / "m.json").predict("what does it cost") == "pricing"


def test_features_handle_empty_and_mixed_text():
    assert features("...") == ["empty"] or "empty" in features("...")
    assert "w:kitna" in features("Kitna kharcha?")


def test_scores_report():
    r = scores_report(["buy", "buy", "spam", "info"], ["buy", "spam", "spam", "info"])
    assert r["accuracy"] == 0.75
    assert r["f1"]["buy"] == pytest.approx(2 / 3)
    assert r["confusion"] == {"buy->spam": 1}
    assert set(r["f1"]) == set(INTENTS)


def test_the_llm_classifier_returns_a_known_intent():
    intent, usage = asyncio.run(classify_with_llm(build_client("fake"), "How much is a website?"))
    assert intent in INTENTS and usage.task == "intent"


def test_the_dataset_is_balanced_and_split():
    train, test = run_intent.load()
    assert len(train) == 75 and len(test) == 50
    for intent in INTENTS:
        assert sum(r["label"] == intent for r in test) == 10


def test_runner_reads_lora_predictions(tmp_path):
    _, test = run_intent.load()
    path = tmp_path / "p.jsonl"
    path.write_text("\n".join(json.dumps({"text": r["text"], "predicted": r["label"]}) for r in test))
    assert run_intent.run_predictions(path, test)["accuracy"] == 1.0
    path.write_text("")
    with pytest.raises(SystemExit):
        run_intent.run_predictions(path, test)


def test_distillation_trains_the_student_on_teacher_labels(monkeypatch):
    train, test = run_intent.load()
    gold = {r["text"]: r["label"] for r in train + test}

    async def teacher(texts):  # a perfect teacher
        return [gold[t] for t in texts], 0.01, 1.0

    monkeypatch.setattr(run_intent, "llm_labels", teacher)
    result = asyncio.run(run_intent.distill(train, test))
    assert result["teacher_agreement"] == 1.0
    assert result["accuracy"] == run_intent.run_baseline(train, test)["accuracy"]


def test_distillation_can_learn_from_unlabeled_messages_but_never_the_test_set(monkeypatch):
    train, test = run_intent.load()
    seen = []

    async def teacher(texts):
        seen.extend(texts)
        return ["info"] * len(texts), 0.0, 1.0

    monkeypatch.setattr(run_intent, "llm_labels", teacher)
    result = asyncio.run(run_intent.distill(train, test, ["Do you make apps?", test[0]["text"], "Do you make apps?"]))
    assert result["student_examples"] == 76
    assert test[0]["text"] not in seen

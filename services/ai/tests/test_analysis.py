"""Step 8.8: the notebook's pandas functions, on a small made-up export."""

import json

import pytest

pd = pytest.importorskip("pandas")  # requirements-analysis.txt; skipped where it isn't installed

from analysis.metrics import cost_by, cost_per_qualified, eval_history, latency_percentiles, load, score_distribution  # noqa: E402


@pytest.fixture
def data(tmp_path):
    (tmp_path / "llm_calls.csv").write_text(
        "id,org_id,conversation_id,website_id,task,provider,model,prompt_version,input_tokens,output_tokens,cost_usd,latency_ms,time_to_first_token_ms,created_at\n"
        "1,o,c1,w1,chat,anthropic,haiku,chat@v3,100,10,0.02,800,300,2026-12-01T10:00:00Z\n"
        "2,o,c1,w1,extraction,anthropic,haiku,extraction@v1,200,50,0.01,900,,2026-12-01T10:05:00Z\n"
        "3,o,c2,w2,chat,openai,mini,chat@v3,100,10,0.03,2000,900,2026-12-02T10:00:00Z\n"
    )
    (tmp_path / "leads.csv").write_text(
        "id,org_id,conversation_id,website_id,intent,score,confidence,status,feedback,prompt_version,has_name,has_contact,has_budget,has_timeline,variant,created_at\n"
        "l1,o,c1,w1,high,80,0.9,won,good,extraction@v1,true,true,true,false,A,2026-12-01T10:06:00Z\n"
        "l2,o,c2,w2,low,20,0.5,new,,extraction@v1,false,false,false,false,B,2026-12-02T10:06:00Z\n"
    )
    (tmp_path / "conversations.csv").write_text("id,org_id,website_id,status,variant,created_at,ended_at,visitor_messages,replies\n")
    return load(tmp_path)


def test_cost_by_task(data):
    t = cost_by(data["llm_calls"], "task")
    assert list(t.index) == ["chat", "extraction"]
    assert t.loc["chat", "cost_usd"] == pytest.approx(0.05)


def test_latency_percentiles_per_model(data):
    p = latency_percentiles(data["llm_calls"])
    assert p.loc["haiku", "latency_p50_ms"] == 800
    assert p.loc["mini", "ttft_p90_ms"] == 900


def test_cost_per_qualified_lead(data):
    c = cost_per_qualified(data["llm_calls"], data["leads"])
    assert c.loc["w1", "cost_per_qualified_usd"] == pytest.approx(0.03)
    assert pd.isna(c.loc["w2", "cost_per_qualified_usd"])


def test_score_bands(data):
    bands = score_distribution(data["leads"])
    assert bands.sum() == 2 and bands.iloc[1] == 1 and bands.iloc[4] == 1


def test_eval_history_reads_result_files(tmp_path):
    (tmp_path / "20261221-101500-anthropic.json").write_text(json.dumps({"totals": {"field_accuracy": 0.9, "cases": 30, "per_field": {}}}))
    (tmp_path / "notes.json").write_text("{}")
    h = eval_history(tmp_path)
    assert list(h["provider"]) == ["anthropic"] and h["field_accuracy"].iloc[0] == 0.9


def test_the_notebook_is_valid_json_with_code():
    from pathlib import Path

    nb = json.loads((Path(__file__).resolve().parent.parent / "notebooks" / "analysis.ipynb").read_text())
    assert nb["nbformat"] == 4 and any(c["cell_type"] == "code" for c in nb["cells"])

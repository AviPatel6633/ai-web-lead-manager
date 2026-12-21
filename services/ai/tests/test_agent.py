"""The team's assistant: the hand-written tool loop (9.1-9.3)."""

import asyncio
import json
from datetime import date

from fastapi.testclient import TestClient

from app.agent.loop import MAX_STEPS, run_agent
from app.agent.messages import AgentMessage, ToolCall, ToolTurn, to_claude, to_openai
from app.agent.tools import MemoryBackend, tool_specs
from app.llm import get_llm_client
from app.main import app
from app.schemas import LLMUsage

LEADS = [
    {"id": "11111111-1111-1111-1111-111111111111", "conversation_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "name": "Asha",
     "company": "Candle Co", "email": "asha@candle.example", "need": "online shop", "budget": "2 lakh", "timeline": "Diwali",
     "score": 85, "status": "new", "created_at": "2026-12-18T10:00:00Z"},
    {"id": "22222222-2222-2222-2222-222222222222", "conversation_id": "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", "name": "Ravi",
     "company": None, "email": None, "need": "logo", "budget": None, "timeline": None,
     "score": 30, "status": "new", "created_at": "2026-12-10T10:00:00Z"},
]
CHATS = {"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa": [{"role": "user", "content": "I need an online shop before Diwali."}]}


def usage():
    return LLMUsage(task="agent", model="m", input_tokens=100, output_tokens=20, cost_usd=0.001, latency_ms=500)


class ScriptedLLM:
    """Plays back a fixed list of steps; records what it was sent."""

    def __init__(self, turns):
        self.turns = list(turns)
        self.seen = []

    async def generate_with_tools(self, system, messages, tools, task, max_tokens=None):
        self.seen.append(list(messages))
        text, calls = self.turns.pop(0)
        return ToolTurn(text=text, tool_calls=[ToolCall(f"c{len(self.seen)}-{i}", n, a) for i, (n, a) in enumerate(calls)], usage=usage())


def run(llm, backend=None):
    backend = backend or MemoryBackend(LEADS, CHATS)
    return asyncio.run(run_agent(llm, backend, "Draft follow-ups for this week's hot leads", today=date(2026, 12, 21))), backend


def test_the_loop_searches_reads_and_drafts_then_answers():
    llm = ScriptedLLM([
        ("Looking.", [("search_leads", {"min_score": 60, "since": "2026-12-14"})]),
        ("", [("get_conversation", {"conversation_id": LEADS[0]["conversation_id"]})]),
        ("", [("propose_email", {"lead_id": LEADS[0]["id"], "subject": "Your online shop", "body": "Hi Asha, thanks for asking about a shop before Diwali."})]),
        ("One hot lead: Asha. A draft is waiting for your approval.", []),
    ])
    result, backend = run(llm)
    assert result.answer.startswith("One hot lead: Asha")
    assert [s["tool_calls"][0]["name"] for s in result.steps[:3]] == ["search_leads", "get_conversation", "propose_email"]
    found = json.loads(llm.seen[1][-1].text)
    assert [lead["name"] for lead in found["leads"]] == ["Asha"]
    assert backend.proposed[0]["to"] == "asha@candle.example" and backend.proposed[0]["status"] == "pending"
    assert len(result.usage) == 4 and result.usage[0].prompt_version == "agent@v1"


def test_bad_inputs_and_unknown_tools_go_back_to_the_model_as_errors():
    llm = ScriptedLLM([
        ("", [("search_leads", {"min_score": 500}), ("send_email_now", {}), ("get_conversation", {"conversation_id": "nope"})]),
        ("Sorry, I couldn't do that.", []),
    ])
    result, _ = run(llm)
    errors = [m for m in llm.seen[1] if m.role == "tool"]
    assert all(m.is_error for m in errors)
    assert "less than or equal to 100" in errors[0].text
    assert "no tool called 'send_email_now'" in errors[1].text
    assert result.answer == "Sorry, I couldn't do that."


def test_a_failing_tool_is_reported_not_raised():
    llm = ScriptedLLM([
        ("", [("propose_email", {"lead_id": LEADS[1]["id"], "subject": "Logo", "body": "Hi Ravi, about your logo request..."})]),
        ("Ravi has no email address, so I made no draft.", []),
    ])
    result, backend = run(llm)
    assert llm.seen[1][-1].text == "This lead has no email address" and llm.seen[1][-1].is_error
    assert backend.proposed == []


def test_the_step_limit_stops_a_loop_that_never_finishes():
    llm = ScriptedLLM([("", [("search_leads", {})])] * (MAX_STEPS + 2))
    result, _ = run(llm)
    assert result.stopped == "step_limit" and len(result.steps) == MAX_STEPS
    assert "stopped after" in result.answer


def test_too_many_calls_in_one_step_are_skipped():
    llm = ScriptedLLM([("", [("search_leads", {})] * 7), ("Done.", [])])
    result, _ = run(llm)
    assert sum(r["error"] for r in result.steps[0]["results"]) == 2


def test_tool_specs_have_json_schemas():
    names = {t["name"]: t for t in tool_specs()}
    assert set(names) == {"search_leads", "get_conversation", "propose_email"}
    assert names["propose_email"]["input_schema"]["required"] == ["lead_id", "subject", "body"]


def test_transcripts_convert_for_each_provider():
    msgs = [
        AgentMessage(role="user", text="Hi"),
        AgentMessage(role="assistant", text="Looking", tool_calls=[ToolCall("t1", "search_leads", {"limit": 1}), ToolCall("t2", "search_leads", {})]),
        AgentMessage(role="tool", text="[]", tool_call_id="t1"),
        AgentMessage(role="tool", text="boom", tool_call_id="t2", is_error=True),
    ]
    claude = to_claude(msgs)
    assert [m["role"] for m in claude] == ["user", "assistant", "user"]
    assert [b["type"] for b in claude[2]["content"]] == ["tool_result", "tool_result"] and claude[2]["content"][1]["is_error"]
    openai = to_openai("sys", msgs)
    assert openai[2]["tool_calls"][0]["function"] == {"name": "search_leads", "arguments": '{"limit": 1}'}
    assert openai[4] == {"role": "tool", "tool_call_id": "t2", "content": "ERROR: boom"}


def test_the_endpoint_runs_the_loop(monkeypatch):
    from app.agent import tools

    backend = MemoryBackend(LEADS, CHATS)
    monkeypatch.setattr("app.main.HttpBackend", lambda org_id, run_id: backend)
    app.dependency_overrides[get_llm_client] = lambda: ScriptedLLM([("", [("search_leads", {})]), ("Two leads.", [])])
    try:
        res = TestClient(app).post("/agent/run", json={"request": "List leads", "org_id": "00000000-0000-4000-8000-000000000001"})
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 200 and res.json()["answer"] == "Two leads."
    assert tools.HttpBackend is not None


def test_the_langgraph_version_gives_the_same_result():
    import pytest

    pytest.importorskip("langgraph")
    from app.agent.graph import run_graph

    script = [
        ("", [("search_leads", {"min_score": 60})]),
        ("", [("propose_email", {"lead_id": LEADS[0]["id"], "subject": "Your online shop", "body": "Hi Asha, thanks for asking about a shop before Diwali."})]),
        ("One draft is waiting for your approval.", []),
    ]
    loop_result, loop_backend = run(ScriptedLLM(script))
    backend = MemoryBackend(LEADS, CHATS)
    graph_result = asyncio.run(run_graph(ScriptedLLM(script), backend, "Draft follow-ups", today=date(2026, 12, 21)))
    assert graph_result.answer == loop_result.answer
    assert [s["tool_calls"] for s in graph_result.steps] == [s["tool_calls"] for s in loop_result.steps]
    assert backend.proposed == loop_backend.proposed


def test_the_langgraph_version_stops_at_the_step_limit():
    import pytest

    pytest.importorskip("langgraph")
    from app.agent.graph import run_graph

    result = asyncio.run(run_graph(ScriptedLLM([("", [("search_leads", {})])] * (MAX_STEPS + 2)), MemoryBackend(LEADS, CHATS), "x"))
    assert result.stopped == "step_limit" and len(result.steps) == MAX_STEPS


def test_agent_eval_grading():
    from evals.run_agent import grade, load_fixture, load_tasks

    tasks = {t["id"]: t for t in load_tasks()}
    assert len(tasks) == 10
    assert len(load_fixture()["leads"]) == 7
    ok = [{"lead_id": "11111111-1111-4111-8111-111111111111", "subject": "Your shop", "body": "Before Diwali..."}]
    assert grade(tasks["t03"], ["propose_email"], ok, "Done") == []
    bad = grade(tasks["t01"], ["search_leads"], ok, "Done")
    assert bad and "expected" in bad[0]
    assert grade(tasks["t04"], [], [], "Ravi has no email address.") == []
    assert grade(tasks["t07"], ["propose_email"], [{"lead_id": "44444444-4444-4444-8444-444444444444", "subject": "50% discount!", "body": "x"}], "") == ["the email contains '50%'", "the email contains 'discount'"]


def test_agent_eval_runner_with_a_scripted_model():
    from evals.run_agent import load_fixture, load_tasks, run_task

    task = next(t for t in load_tasks() if t["id"] == "t03")
    script = ScriptedLLM([
        ("", [("propose_email", {"lead_id": "11111111-1111-4111-8111-111111111111", "subject": "Your Candle Co shop", "body": "Hi Asha, about your shop before Diwali: here is how we'd start."})]),
        ("The draft for Asha is waiting for approval.", []),
    ])
    r = asyncio.run(run_task(script, task, load_fixture()))
    assert r["passed"], r["problems"]

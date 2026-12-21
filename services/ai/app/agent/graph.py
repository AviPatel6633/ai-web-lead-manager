"""9.4: the same assistant rebuilt on LangGraph.

The graph has two nodes and one decision, the same shape as the hand-written
loop in loop.py:

    START -> model --(tool calls?)--> tools -> model -> ... -> END

It reuses the loop's prompt, tools, backends, validation and limits, and our
own LLMClient for the model call (no LangChain chat model), so the two can be
compared on the same agent evals (9.6). The comparison is in
docs/Agent-Framework-Comparison.md.
"""

import operator
from datetime import date
from typing import Annotated, TypedDict

from langgraph.graph import END, START, StateGraph

from app.agent.loop import AGENT_PROMPT, MAX_CALLS_PER_STEP, MAX_STEPS, AgentResult, run_tool
from app.agent.messages import AgentMessage
from app.agent.tools import AgentBackend, tool_specs
from app.llm import LLMClient
from app.prompts import PROMPT_VERSIONS
from app.schemas import LLMUsage


class State(TypedDict):
    messages: Annotated[list[AgentMessage], operator.add]
    steps: Annotated[list[dict], operator.add]
    usage: Annotated[list[LLMUsage], operator.add]
    answer: str


def build_graph(llm: LLMClient, backend: AgentBackend, today: date | None = None):
    system = AGENT_PROMPT.format(today=(today or date.today()).isoformat())
    tools = tool_specs()

    async def model(state: State) -> dict:
        turn = await llm.generate_with_tools(system, state["messages"], tools=tools, task="agent")
        step = {"step": len(state["steps"]) + 1, "text": turn.text, "tool_calls": [], "results": []}
        update: dict = {"usage": [turn.usage.model_copy(update={"prompt_version": PROMPT_VERSIONS["agent"]})], "steps": [step]}
        if turn.tool_calls:
            step["tool_calls"] = [{"id": c.id, "name": c.name, "input": c.input} for c in turn.tool_calls]
            update["messages"] = [AgentMessage(role="assistant", text=turn.text, tool_calls=turn.tool_calls)]
        else:
            update["answer"] = turn.text.strip() or "Done."
        return update

    async def run_tools(state: State) -> dict:
        last = state["messages"][-1]
        results, messages = [], []
        for i, call in enumerate(last.tool_calls):
            if i >= MAX_CALLS_PER_STEP:
                text, error = f"Skipped: at most {MAX_CALLS_PER_STEP} tool calls per step.", True
            else:
                text, error = await run_tool(backend, call)
            results.append({"id": call.id, "error": error, "content": text[:500]})
            messages.append(AgentMessage(role="tool", text=text, tool_call_id=call.id, is_error=error))
        # Steps are appended by model(); the results belong to the latest one.
        state["steps"][-1]["results"] = results
        return {"messages": messages}

    def route(state: State) -> str:
        if state.get("answer"):
            return END
        if len(state["steps"]) >= MAX_STEPS:
            return END
        return "tools"

    graph = StateGraph(State)
    graph.add_node("model", model)
    graph.add_node("tools", run_tools)
    graph.add_edge(START, "model")
    graph.add_conditional_edges("model", route, {"tools": "tools", END: END})
    graph.add_edge("tools", "model")
    return graph.compile()


async def run_graph(llm: LLMClient, backend: AgentBackend, request: str, today: date | None = None) -> AgentResult:
    app = build_graph(llm, backend, today)
    # Each step is two graph nodes; leave room so our own MAX_STEPS decides.
    final = await app.ainvoke(
        {"messages": [AgentMessage(role="user", text=request)], "steps": [], "usage": [], "answer": ""},
        config={"recursion_limit": MAX_STEPS * 2 + 2},
    )
    if final.get("answer"):
        return AgentResult(answer=final["answer"], steps=final["steps"], usage=final["usage"])
    return AgentResult(
        answer=f"I stopped after {MAX_STEPS} steps without finishing. Any drafts made so far are waiting for approval; try a narrower request.",
        steps=final["steps"],
        usage=final["usage"],
        stopped="step_limit",
    )

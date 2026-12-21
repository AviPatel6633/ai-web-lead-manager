# The assistant: hand-written loop vs LangGraph (step 9.4)

Both versions run the same assistant: the same prompt (`agent@v1`), tools, input validation, step limit (8), calls-per-step limit (5) and approval rule. They are swapped with `engine` (`loop` or `graph`) on `POST /agent/run`, and compared on the same 10 agent eval tasks (`python -m evals.run_agent --engine loop|graph`).

| | Hand-written loop (`app/agent/loop.py`) | LangGraph (`app/agent/graph.py`) |
|---|---|---|
| Size | ~90 lines | ~80 lines, plus the `langgraph` and `langchain-core` packages |
| How the flow reads | A `for` loop: call the model, run tools, repeat | Nodes (`model`, `tools`) and a conditional edge (`route`) |
| State | Local variables | A typed state dict with reducers (`operator.add` appends messages, steps and usage) |
| Step limit | `range(MAX_STEPS)` | Our `route` stops at `MAX_STEPS`; LangGraph's `recursion_limit` is a second guard |
| Errors | Tool errors become error results; LLM errors raise | The same (the nodes call the same `run_tool`) |
| Pause for a person mid-run | Would need our own saved state and a resume endpoint | Built in: checkpointers and `interrupt()` |
| Branching or parallel steps later | More code each time | Add nodes and edges |
| Tracing | Our OpenTelemetry spans per LLM call | The same spans; LangGraph adds its own if LangSmith is configured |
| Debugging | A plain stack trace | Graph runtime frames in between |
| Dependencies | None beyond our LLM clients | Two packages to keep up to date |

## Decision

The hand-written loop stays the default (Decision B8). The assistant's flow is one loop with one exit, and approval happens **after** the run (drafts wait in the database), so it never has to pause mid-run, which is where LangGraph helps most. The loop has no extra dependency, and anyone can read it in a minute.

Switch to LangGraph when one of these becomes real:

- the assistant has to wait for a person in the middle of a task (ask, then continue with the answer), or
- the flow grows branches (a research step, a planning step, a sub-agent per lead) or long runs that must survive a restart (its checkpointers).

On the evals, compare task success, steps and cost per task for both engines with a real key; with the same model and tools they should score the same, and any gap points at a difference in how the two pass messages or stop.

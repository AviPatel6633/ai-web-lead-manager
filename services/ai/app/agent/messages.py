"""The agent's own transcript format (9.1), converted per provider.

Claude and OpenAI-style APIs shape tool calls differently, so the loop keeps a
neutral transcript and each provider converts it just before the call.
"""

from dataclasses import dataclass, field
import json

from app.schemas import LLMUsage


@dataclass
class ToolCall:
    id: str
    name: str
    input: dict


@dataclass
class AgentMessage:
    role: str  # "user", "assistant" or "tool"
    text: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    # role "tool": the call this answers, and whether the tool failed (9.2).
    tool_call_id: str = ""
    is_error: bool = False


@dataclass
class ToolTurn:
    """One model step: what it said and which tools it wants to call."""

    text: str
    tool_calls: list[ToolCall]
    usage: LLMUsage
    stop_reason: str = ""


def to_claude(messages: list[AgentMessage]) -> list[dict]:
    out: list[dict] = []
    for m in messages:
        if m.role == "tool":
            block = {"type": "tool_result", "tool_use_id": m.tool_call_id, "content": m.text, "is_error": m.is_error}
            # Results of one step go back together, in one user message.
            if out and out[-1]["role"] == "user" and isinstance(out[-1]["content"], list):
                out[-1]["content"].append(block)
            else:
                out.append({"role": "user", "content": [block]})
        elif m.role == "assistant":
            blocks: list[dict] = [{"type": "text", "text": m.text}] if m.text else []
            blocks += [{"type": "tool_use", "id": c.id, "name": c.name, "input": c.input} for c in m.tool_calls]
            out.append({"role": "assistant", "content": blocks or [{"type": "text", "text": ""}]})
        else:
            out.append({"role": "user", "content": m.text})
    return out


def to_openai(system: str, messages: list[AgentMessage]) -> list[dict]:
    from app.llm import plain_system

    out: list[dict] = [{"role": "system", "content": plain_system(system)}]
    for m in messages:
        if m.role == "tool":
            content = ("ERROR: " if m.is_error else "") + m.text
            out.append({"role": "tool", "tool_call_id": m.tool_call_id, "content": content})
        elif m.role == "assistant":
            msg: dict = {"role": "assistant", "content": m.text or None}
            if m.tool_calls:
                msg["tool_calls"] = [
                    {"id": c.id, "type": "function", "function": {"name": c.name, "arguments": json.dumps(c.input)}}
                    for c in m.tool_calls
                ]
            out.append(msg)
        else:
            out.append({"role": "user", "content": m.text})
    return out

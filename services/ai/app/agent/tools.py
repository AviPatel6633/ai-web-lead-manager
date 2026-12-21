"""The assistant's tools (9.1, 9.2) and where they get their data.

Three tools, all scoped to one organization by the backend:
- search_leads: find leads by status, score, date or words
- get_conversation: read a lead's chat
- propose_email: draft a follow-up email that waits for a person to approve
  it in the dashboard (9.3). The assistant can never send anything itself.

Inputs are validated with pydantic before a tool runs; a bad input goes back
to the model as an error it can fix, not as a crash.
"""

from datetime import date
from typing import Literal, Protocol

import httpx
from pydantic import BaseModel, Field, ValidationError

from app.config import settings


class SearchLeadsInput(BaseModel):
    status: Literal["new", "contacted", "won", "lost"] | None = None
    min_score: int | None = Field(default=None, ge=0, le=100)
    since: date | None = Field(default=None, description="Only leads created on or after this day (YYYY-MM-DD)")
    query: str | None = Field(default=None, max_length=100, description="Words to find in name, company, email or need")
    limit: int = Field(default=10, ge=1, le=25)


class GetConversationInput(BaseModel):
    conversation_id: str = Field(pattern=r"^[0-9a-f-]{36}$")


class ProposeEmailInput(BaseModel):
    lead_id: str = Field(pattern=r"^[0-9a-f-]{36}$")
    subject: str = Field(min_length=3, max_length=150)
    body: str = Field(min_length=20, max_length=4000)


TOOLS: dict[str, tuple[type[BaseModel], str]] = {
    "search_leads": (
        SearchLeadsInput,
        "Find this business's leads. Returns id, conversation_id, name, company, email, need, budget, "
        "timeline, score (0-100, 60+ is qualified), status and created_at, newest first.",
    ),
    "get_conversation": (
        GetConversationInput,
        "Read the chat behind a lead (use the lead's conversation_id): the visitor's and assistant's messages.",
    ),
    "propose_email": (
        ProposeEmailInput,
        "Draft a follow-up email to a lead that has an email address. It is NOT sent: a person reviews and "
        "approves it in the dashboard. Write it in the business's voice, short and specific to the chat.",
    ),
}


def tool_specs() -> list[dict]:
    """The tools in the shape the LLM APIs take."""
    specs = []
    for name, (model, description) in TOOLS.items():
        schema = model.model_json_schema()
        schema.pop("title", None)
        specs.append({"name": name, "description": description, "input_schema": schema})
    return specs


class ToolInputError(ValueError):
    pass


def validate(name: str, raw: dict) -> BaseModel:
    if name not in TOOLS:
        raise ToolInputError(f"There is no tool called {name!r}. Use one of: {', '.join(TOOLS)}.")
    try:
        return TOOLS[name][0].model_validate(raw)
    except ValidationError as exc:
        problems = "; ".join(f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors())
        raise ToolInputError(f"Invalid input for {name}: {problems}") from exc


class AgentBackend(Protocol):
    async def search_leads(self, args: SearchLeadsInput) -> list[dict]: ...
    async def get_conversation(self, args: GetConversationInput) -> dict: ...
    async def propose_email(self, args: ProposeEmailInput) -> dict: ...


class ToolFailed(Exception):
    """A tool ran but failed (not found, no email address...): reported to the model."""


class HttpBackend:
    """The real tools: apps/api's internal agent endpoints, scoped to one
    organization (row-level security there) and one run."""

    def __init__(self, org_id: str, run_id: str | None) -> None:
        self.org_id = org_id
        self.run_id = run_id

    async def _call(self, method: str, path: str, json: dict | None = None) -> dict:
        if not settings.api_internal_url:
            raise ToolFailed("API_INTERNAL_URL is not set, so the assistant can't reach the leads")
        from opentelemetry import propagate

        headers = {"x-internal-token": settings.internal_token, "x-org-id": self.org_id}
        propagate.inject(headers)
        async with httpx.AsyncClient(timeout=15) as http:
            try:
                r = await http.request(method, f"{settings.api_internal_url.rstrip('/')}/api/internal/agent{path}", json=json, headers=headers)
            except httpx.HTTPError as exc:
                raise ToolFailed(f"Could not reach the leads: {exc}") from exc
        body = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
        if r.status_code >= 400:
            raise ToolFailed(str(body.get("detail", f"HTTP {r.status_code}")))
        return body

    async def search_leads(self, args: SearchLeadsInput) -> list[dict]:
        return (await self._call("POST", "/leads/search", args.model_dump(mode="json")))["leads"]

    async def get_conversation(self, args: GetConversationInput) -> dict:
        return await self._call("GET", f"/conversations/{args.conversation_id}")

    async def propose_email(self, args: ProposeEmailInput) -> dict:
        return await self._call("POST", "/actions", {"run_id": self.run_id, **args.model_dump()})


class MemoryBackend:
    """Tools over a fixed list of leads: for tests and the agent evals (9.6)."""

    def __init__(self, leads: list[dict], conversations: dict[str, list[dict]]) -> None:
        self.leads = leads
        self.conversations = conversations
        self.proposed: list[dict] = []

    async def search_leads(self, args: SearchLeadsInput) -> list[dict]:
        out = []
        for lead in sorted(self.leads, key=lambda x: x["created_at"], reverse=True):
            if args.status and lead["status"] != args.status:
                continue
            if args.min_score is not None and lead["score"] < args.min_score:
                continue
            if args.since and lead["created_at"][:10] < args.since.isoformat():
                continue
            if args.query:
                text = " ".join(str(lead.get(k) or "") for k in ("name", "company", "email", "need")).lower()
                if args.query.lower() not in text:
                    continue
            out.append(lead)
        return out[: args.limit]

    async def get_conversation(self, args: GetConversationInput) -> dict:
        if args.conversation_id not in self.conversations:
            raise ToolFailed("Conversation not found")
        return {"conversation_id": args.conversation_id, "messages": self.conversations[args.conversation_id]}

    async def propose_email(self, args: ProposeEmailInput) -> dict:
        lead = next((x for x in self.leads if x["id"] == args.lead_id), None)
        if not lead:
            raise ToolFailed("Lead not found")
        if not lead.get("email"):
            raise ToolFailed("This lead has no email address")
        action = {"id": f"act-{len(self.proposed) + 1}", "to": lead["email"], **args.model_dump(), "status": "pending"}
        self.proposed.append(action)
        return {"action_id": action["id"], "status": "pending", "to": lead["email"]}

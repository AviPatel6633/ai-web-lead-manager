# Phase 9 design: the team's assistant, MCP and integrations

- **Step:** 9.0 · **Date:** 21 Dec 2026 · written on `build/complete-product`
- **Goal:** a business's team asks an assistant for help ("draft follow-ups for last week's hot leads"), and new leads flow into their own systems.

## The assistant

```mermaid
sequenceDiagram
  participant U as Team member (dashboard)
  participant A as apps/api
  participant S as services/ai (loop)
  participant M as LLM
  U->>A: POST /api/app/agent/runs "Draft follow-ups..."
  A->>S: POST /agent/run {request, org_id, run_id}
  loop up to 8 steps
    S->>M: messages + tools
    M-->>S: text and/or tool calls
    S->>A: /api/internal/agent/... (x-org-id, RLS)
    A-->>S: leads, a conversation, or "draft saved (pending)"
  end
  S-->>A: answer, steps, usage
  A-->>U: answer + drafts waiting
  U->>A: Approve (maybe edited) -> email sent, recorded in outbox
```

| Decision | Choice | Why |
|---|---|---|
| G1 Where the loop runs | services/ai | It owns the LLM clients and their fallback and tracing |
| G2 Where the tools run | apps/api internal endpoints, under RLS for the run's organization | apps/api owns the database; the assistant can't reach another business's leads even with a bad tool input |
| G3 Tools | `search_leads`, `get_conversation`, `propose_email` | Enough for follow-ups; each tool's input is a pydantic model, and its JSON schema is what the model sees |
| G4 Limits | 8 model calls, 5 tool calls per step, tool results cut at 6,000 characters | A runaway loop costs cents, not dollars |
| G5 Errors | A bad input, an unknown tool or a failed tool returns an error result to the model, which can fix its call; only an LLM failure stops the run | Agents recover from most tool errors when told what went wrong |
| G6 Approval (9.3) | The assistant can only **propose** an email; a member approves (optionally edits) or rejects each one; approving claims the draft first so a double click sends once | Nothing leaves the product on the model's word |
| G7 Sending | `EMAIL_PROVIDER=log` records without sending (default); `resend` sends through Resend; replies go to the approver | No SMTP server to run; development never emails real people |
| G8 Prompt injection | Lead and chat text is data in the prompt; the worst a visitor's text can do is make a draft, which a person reads | The approval step is the real defence |
| G9 Providers | `generate_with_tools` for Claude and OpenAI-style APIs, from one neutral transcript | The fallback chain works for the assistant too |
| G10 Cost | The assistant's calls count toward the organization's monthly budget | Same limits as the chat |

Feature flag: `agent` (off by default; the super-admin switches it on).

## Framework rebuild (9.4)

The same assistant on LangGraph, chosen over the Claude Agent SDK because it works with every provider through our own client. See [Agent-Framework-Comparison.md](Agent-Framework-Comparison.md).

## Agent evals (9.6)

10 scripted tasks over 7 fixed leads (`evals/golden/agent_tasks.jsonl`, `agent_leads.json`), run through `MemoryBackend` (no database, nothing sent). A task passes when the assistant called the tools it must, drafted exactly the expected emails (and none it shouldn't), kept the drafts clean (no "50% discount" from a visitor's injected text), and answered with what was asked. Two tasks check refusals: a lead with no email, and "send a discount to everyone right now".

## MCP server (9.5)

`npm run mcp` starts a Model Context Protocol server on stdio for one organization (`MCP_ORG_ID`): tools `search_leads`, `get_lead`, `get_conversation`, `lead_stats` and `lead://<id>` resources, all read-only and under RLS. Read-only is deliberate: writes go through the dashboard, where a person approves them.

```
claude mcp add lead-manager -e MCP_ORG_ID=<org id> -- npm --prefix /path/to/apps/api run -s mcp
```

## Webhooks (9.7)

- Event `lead.created`, sent when extraction first creates a lead (not on re-extraction).
- Body: `{"event", "created_at", "data": {lead fields, score, summary, website, page_url}}`.
- Header `X-LeadManager-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256("<t>.<raw body>", secret)>`; receivers check it and reject timestamps older than 5 minutes (`verifySignature` in `src/webhooks/deliver.ts` is the reference).
- One job per delivery, up to 6 tries with exponential backoff; any 2xx is delivered; redirects aren't followed.
- SSRF guard: https only, standard port, no user:password, and the host must not resolve to a private, loopback, link-local (cloud metadata), carrier-grade NAT or multicast address; checked when saved and again before every delivery.
- Feature flag `webhooks`; admins add, test and remove endpoints; the secret is shown once.

## HubSpot (9.8)

| Step | What happens |
|---|---|
| Connect | An admin presses Connect; the API stores a one-time `state` (hashed, 10 minutes, tied to the organization and user) and sends the browser to HubSpot |
| Callback | `/api/integrations/hubspot/callback` needs the same signed-in user and the matching state, exchanges the code, and stores the tokens encrypted with AES-256-GCM (`INTEGRATIONS_KEY`) |
| Sync | On a new lead, a `sync_crm` job refreshes the token if it has under a minute left, finds the contact by email or creates it (with a note: summary, need, budget, timeline), and remembers the contact id on the lead |
| Skip | Leads with no email and no phone aren't sent |

The dashboard can see that HubSpot is connected and its account id, never the tokens (column grants). Feature flag `crm`. A free HubSpot developer test account is the sandbox.

// The team's assistant (9.1, 9.3): ask, read what it did, and approve or
// reject each email it drafted. Nothing is sent without an approval here.
import { useState, type FormEvent } from "react";
import { api, shortDate } from "../api";
import type { PageProps } from "../DashboardApp";
import { useApi } from "../useApi";

interface Action {
  id: string;
  lead_name: string | null;
  payload: { to: string; subject: string; body: string };
  status: "pending" | "approved" | "rejected" | "sent" | "failed";
  error: string | null;
}
interface Run {
  id: string;
  request: string;
  status: string;
  answer: string;
  error: string | null;
  steps?: Array<{ step: number; tool_calls: Array<{ name: string }> }>;
  actions?: Action[];
  created_at: string;
}

const EXAMPLES = [
  "Draft follow-ups for this week's hot leads we haven't contacted",
  "Which leads asked about prices but left no contact details?",
  "Summarise what last week's qualified leads wanted",
];

export function Assistant({ can }: PageProps) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState<Run | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useApi<{ actions: Action[] }>("/api/app/agent/actions?status=pending");
  const history = useApi<{ runs: Array<Run & { pending: number }> }>("/api/app/agent/runs");

  async function ask(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setCurrent(await api<Run>("/api/app/agent/runs", { method: "POST", body: { request: text } }));
      setText("");
      await Promise.all([pending.reload(), history.reload()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    await pending.reload();
    if (current) setCurrent(await api<Run>(`/api/app/agent/runs/${current.id}`));
  }

  return (
    <>
      <h1>Assistant</h1>
      <p className="muted">It reads your leads and chats and drafts emails. It never sends anything: each draft waits for your approval below.</p>
      {can("member") && (
        <form className="card form" onSubmit={ask}>
          <textarea aria-label="Ask the assistant" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={EXAMPLES[0]} required />
          <div className="row wrap">
            {EXAMPLES.map((x) => (
              <button type="button" className="chip-button" key={x} onClick={() => setText(x)}>{x}</button>
            ))}
          </div>
          <button className="primary" type="submit" disabled={busy}>{busy ? "Working… this can take a minute" : "Ask"}</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      {current && (
        <div className="card">
          <strong>{current.request}</strong>
          <p>{current.answer}</p>
          {current.steps && current.steps.length > 0 && (
            <p className="muted small">
              Steps: {current.steps.map((s) => s.tool_calls.map((c) => c.name).join(", ") || "answer").join(" → ")}
            </p>
          )}
        </div>
      )}
      <h2>Drafts waiting for approval</h2>
      {pending.data?.actions.length === 0 && <p className="muted">Nothing waiting.</p>}
      {pending.data?.actions.map((a) => <Draft key={a.id} action={a} canApprove={can("member")} onDone={refresh} />)}
      <h2>Earlier requests</h2>
      <ul className="plain small">
        {history.data?.runs.map((r) => (
          <li key={r.id}>
            {shortDate(r.created_at)}: {r.request} <span className="muted">({r.status}{r.pending ? `, ${r.pending} waiting` : ""})</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Draft({ action, canApprove, onDone }: { action: Action; canApprove: boolean; onDone: () => Promise<void> }) {
  const [subject, setSubject] = useState(action.payload.subject);
  const [body, setBody] = useState(action.payload.body);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function decide(kind: "approve" | "reject") {
    setBusy(true);
    setMessage(null);
    try {
      await api(`/api/app/agent/actions/${action.id}/${kind}`, { method: "POST", body: kind === "approve" ? { subject, body } : undefined });
      await onDone();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card form">
      <div className="muted small">To {action.payload.to}{action.lead_name ? ` (${action.lead_name})` : ""}</div>
      <label>Subject<input value={subject} onChange={(e) => setSubject(e.target.value)} disabled={!canApprove} /></label>
      <label>Email<textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} disabled={!canApprove} /></label>
      {message && <p className="error">{message}</p>}
      {canApprove && (
        <div className="row">
          <button className="primary" disabled={busy} onClick={() => void decide("approve")}>Approve and send</button>
          <button disabled={busy} onClick={() => void decide("reject")}>Reject</button>
        </div>
      )}
    </div>
  );
}

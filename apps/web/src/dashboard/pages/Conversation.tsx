// Conversation viewer (8.2): the chat next to its lead and sources, with the
// team's feedback (8.6) and what the conversation cost.
import { useEffect, useState } from "react";
import { api, money, shortDate } from "../api";
import type { PageProps } from "../DashboardApp";
import { Link } from "../router";
import { useApi } from "../useApi";
import { STATUSES } from "./Leads";
import { DeleteConversation } from "./Privacy";

interface ConversationData {
  conversation: { id: string; status: string; page_url: string | null; created_at: string; website: string | null; variant: string | null };
  messages: Array<{ id: string; role: "user" | "assistant"; content: string; citations: string[] | null; created_at: string }>;
  lead: (Record<string, any> & { id: string }) | null;
  sources: Array<{ id: string; title: string; filename: string; heading: string | null; excerpt: string }>;
  attachments: Array<{ id: string; filename: string; media_type: string }>;
  safety: Array<{ kind: string; created_at: string }>;
  calls: Array<{ task: string; model: string; cost_usd: number; latency_ms: number; prompt_version: string | null; trace_id: string | null }>;
  costUsd: number;
}

const FIELDS = ["name", "company", "email", "phone", "need", "budget", "timeline"] as const;
const SAFETY: Record<string, string> = {
  injection: "Tried to change the assistant's rules",
  indirect_injection: "A document or file held hidden instructions",
  input_flagged: "Harmful message",
  output_flagged: "A reply was held back",
  invented_price: "A reply with an unlisted price was replaced",
  off_topic: "Off-topic",
  rate_limited: "Sent too many messages",
};

export function Conversation({ can, id }: PageProps & { id: string }) {
  const { data, error, reload } = useApi<ConversationData>(`/api/app/conversations/${id}`);
  const [fix, setFix] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const lead = data?.lead;

  useEffect(() => {
    if (lead) {
      setNotes(lead.notes ?? "");
      setFix(Object.fromEntries(FIELDS.map((f) => [f, (lead.corrections?.[f] ?? lead[f] ?? "") as string])));
    }
  }, [lead]);

  async function save(body: Record<string, unknown>, message: string) {
    if (!lead) return;
    setSaved(null);
    try {
      await api(`/api/app/leads/${lead.id}`, { method: "PATCH", body });
      setSaved(message);
      await reload();
    } catch (err) {
      setSaved(err instanceof Error ? err.message : String(err));
    }
  }

  function saveCorrections() {
    const corrections: Record<string, string | null> = {};
    for (const f of FIELDS) {
      const value = fix[f]?.trim() || null;
      if (value !== (lead![f] ?? null)) corrections[f] = value;
    }
    void save({ feedback: "bad", corrections }, "Saved as a correction. It becomes a test case for the extraction.");
  }

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const { conversation: c } = data;
  return (
    <>
      <p><Link to="/app/leads">← Leads</Link></p>
      <h1>{lead?.name || lead?.email || "Conversation"}</h1>
      <p className="muted small">
        {c.website ?? "Test chat"} · {shortDate(c.created_at)} · {c.status}
        {c.page_url && <> · started on <a href={c.page_url} target="_blank" rel="noreferrer">{new URL(c.page_url).pathname}</a></>}
        {c.variant && <> · A/B variant {c.variant}</>} · cost {money(data.costUsd)}
      </p>
      {can("admin") && <DeleteConversation id={id} />}
      <div className="split">
        <section className="card transcript" aria-label="Transcript">
          {data.messages.map((m) => (
            <div key={m.id} className={`bubble ${m.role}`}>
              <div>{m.content}</div>
              {m.citations?.length ? <div className="muted small">Sources: {m.citations.map((s) => `[${s}]`).join(" ")}</div> : null}
            </div>
          ))}
          {data.attachments.length > 0 && (
            <p className="muted small">Files: {data.attachments.map((a) => a.filename).join(", ")}</p>
          )}
        </section>
        <aside>
          {lead ? (
            <div className="card">
              <div className="row-between">
                <strong>Lead</strong>
                <span className={`score ${lead.score >= 60 ? "hot" : ""}`}>{lead.score}</span>
              </div>
              <p className="small">{lead.summary}</p>
              <dl className="fields">
                {FIELDS.map((f) => (
                  <div key={f}>
                    <dt>{f}</dt>
                    <dd>
                      {can("member") ? (
                        <input aria-label={f} value={fix[f] ?? ""} onChange={(e) => setFix({ ...fix, [f]: e.target.value })} />
                      ) : (lead[f] ?? "—")}
                    </dd>
                  </div>
                ))}
              </dl>
              {can("member") && (
                <>
                  <label className="small">
                    Status{" "}
                    <select value={lead.status} onChange={(e) => void save({ status: e.target.value }, "Status saved.")}>
                      {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </label>
                  <textarea aria-label="Notes" rows={3} placeholder="Notes for the team" value={notes} onChange={(e) => setNotes(e.target.value)} />
                  <div className="row wrap">
                    <button onClick={() => void save({ notes }, "Notes saved.")}>Save notes</button>
                    <button onClick={() => void save({ feedback: "good" }, "Marked as a good lead.")}>Lead is right</button>
                    <button onClick={saveCorrections}>Save corrections</button>
                  </div>
                  {lead.feedback && <p className="muted small">Marked {lead.feedback === "good" ? "right" : "wrong, with corrections"}.</p>}
                  {saved && <p className="muted small">{saved}</p>}
                </>
              )}
            </div>
          ) : (
            <p className="muted">No lead yet. It's made when the chat goes quiet.</p>
          )}
          {data.sources.length > 0 && (
            <div className="card">
              <strong>Sources the replies cited</strong>
              {data.sources.map((s) => (
                <p key={s.id} className="small"><b>[{s.id}] {s.title}{s.heading ? `, ${s.heading}` : ""}</b><br />{s.excerpt}</p>
              ))}
            </div>
          )}
          {data.safety.length > 0 && (
            <div className="card">
              <strong>Safety checks</strong>
              <ul className="plain small">{data.safety.map((s, i) => <li key={i}>{SAFETY[s.kind] ?? s.kind}</li>)}</ul>
            </div>
          )}
          <details className="card small">
            <summary>AI calls ({data.calls.length})</summary>
            <ul className="plain">
              {data.calls.map((k, i) => (
                <li key={i}>{k.task} · {k.model} · {money(k.cost_usd)} · {k.latency_ms} ms{k.prompt_version ? ` · ${k.prompt_version}` : ""}{k.trace_id ? ` · trace ${k.trace_id.slice(0, 8)}` : ""}</li>
              ))}
            </ul>
          </details>
        </aside>
      </div>
    </>
  );
}

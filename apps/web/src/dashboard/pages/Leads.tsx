// Lead list (8.1): filters, status, and a link to each conversation.
import { useState } from "react";
import { api, shortDate } from "../api";
import type { PageProps } from "../DashboardApp";
import { Link } from "../router";
import { useApi } from "../useApi";

export interface LeadRow {
  id: string;
  conversation_id: string;
  name: string | null;
  company: string | null;
  email: string | null;
  phone: string | null;
  need: string | null;
  budget: string | null;
  timeline: string | null;
  intent: string;
  score: number;
  summary: string;
  status: "new" | "contacted" | "won" | "lost";
  feedback: "good" | "bad" | null;
  website: string | null;
  created_at: string;
}

export const STATUSES = ["new", "contacted", "won", "lost"] as const;

export function leadQuery(f: { status: string; qualified: boolean; q: string; feedback: string }): string {
  const p = new URLSearchParams();
  if (f.status) p.set("status", f.status);
  if (f.qualified) p.set("qualified", "true");
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.feedback) p.set("feedback", f.feedback);
  const s = p.toString();
  return `/api/app/leads${s ? `?${s}` : ""}`;
}

export function Leads({ can }: PageProps) {
  const [filters, setFilters] = useState({ status: "", qualified: false, q: "", feedback: "" });
  const [search, setSearch] = useState("");
  const { data, error, reload } = useApi<{ leads: LeadRow[]; total: number }>(leadQuery(filters));

  async function setStatus(lead: LeadRow, status: string) {
    await api(`/api/app/leads/${lead.id}`, { method: "PATCH", body: { status } });
    await reload();
  }

  return (
    <>
      <h1>Leads</h1>
      <form
        className="row wrap filters"
        onSubmit={(e) => {
          e.preventDefault();
          setFilters({ ...filters, q: search });
        }}
      >
        <input aria-label="Search leads" placeholder="Search name, company, email or need" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label="Status" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
          <option value="">Any status</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select aria-label="Feedback" value={filters.feedback} onChange={(e) => setFilters({ ...filters, feedback: e.target.value })}>
          <option value="">Any feedback</option>
          <option value="good">Marked good</option>
          <option value="bad">Marked wrong</option>
          <option value="none">Not reviewed</option>
        </select>
        <label className="inline">
          <input type="checkbox" checked={filters.qualified} onChange={(e) => setFilters({ ...filters, qualified: e.target.checked })} /> Qualified only
        </label>
        <button type="submit">Search</button>
      </form>
      {error && <p className="error">{error}</p>}
      <p className="muted small">{data ? `${data.total} lead${data.total === 1 ? "" : "s"}` : "Loading…"}</p>
      <table className="table">
        <thead>
          <tr><th>Score</th><th>Who</th><th>Need</th><th>Budget</th><th>Website</th><th>Date</th><th>Status</th></tr>
        </thead>
        <tbody>
          {data?.leads.map((l) => (
            <tr key={l.id}>
              <td><span className={`score ${l.score >= 60 ? "hot" : ""}`}>{l.score}</span></td>
              <td>
                <Link to={`/app/leads/${l.conversation_id}`}>{l.name || l.email || l.phone || "Unknown visitor"}</Link>
                {l.company && <div className="muted small">{l.company}</div>}
              </td>
              <td className="clip">{l.need ?? "—"}</td>
              <td>{l.budget ?? "—"}</td>
              <td>{l.website ?? "Test chat"}</td>
              <td>{shortDate(l.created_at)}</td>
              <td>
                {can("member") ? (
                  <select aria-label={`Status of ${l.name ?? "lead"}`} value={l.status} onChange={(e) => void setStatus(l, e.target.value)}>
                    {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                ) : l.status}
              </td>
            </tr>
          ))}
          {data?.leads.length === 0 && <tr><td colSpan={7} className="muted">No leads match.</td></tr>}
        </tbody>
      </table>
    </>
  );
}

// Analytics (8.3) and cost per qualified lead (8.5).
import { useState } from "react";
import { money } from "../api";
import type { PageProps } from "../DashboardApp";
import { useApi } from "../useApi";

interface AnalyticsData {
  days: number;
  qualifiedScore: number;
  websites: Array<{ website: string; conversations: number; leads: number; qualified: number; won: number; conversion_rate: number | null; avg_score: number | null; cost_usd: number; cost_per_qualified_usd: number | null; avg_reply_ms: number | null }>;
  daily: Array<{ day: string; conversations: number; qualified: number; cost_usd: number }>;
  models: Array<{ model: string; provider: string; conversations: number; qualified: number; cost_usd: number; cost_per_qualified_usd: number | null }>;
  funnel: { conversations: number; engaged: number; leads: number; qualified: number; contacted: number; won: number };
}

const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 1000) / 10}%`);

export function Analytics(_: PageProps) {
  const [days, setDays] = useState(30);
  const { data, error } = useApi<AnalyticsData>(`/api/app/analytics?days=${days}`);
  if (error) return <p className="error">{error}</p>;
  const max = Math.max(1, ...(data?.daily.map((d) => d.conversations) ?? [1]));
  const f = data?.funnel;
  const steps: Array<[string, number]> = f
    ? [["Chats", f.conversations], ["2+ messages", f.engaged], ["Leads", f.leads], [`Qualified (${data!.qualifiedScore}+)`, f.qualified], ["Contacted", f.contacted], ["Won", f.won]]
    : [];
  return (
    <>
      <div className="row-between">
        <h1>Analytics</h1>
        <select aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </div>
      {!data ? <p className="muted">Loading…</p> : (
        <>
          <div className="card">
            <strong>Chats per day</strong>
            <div className="bars" role="img" aria-label="Chats per day">
              {data.daily.map((d) => (
                <span key={d.day} title={`${d.day}: ${d.conversations} chats, ${d.qualified} qualified, ${money(d.cost_usd)}`} style={{ height: `${(d.conversations / max) * 100}%` }}>
                  <i style={{ height: d.conversations ? `${(d.qualified / d.conversations) * 100}%` : 0 }} />
                </span>
              ))}
            </div>
            <p className="muted small">Darker part: qualified leads.</p>
          </div>
          <div className="card">
            <strong>Funnel</strong>
            <ol className="funnel">
              {steps.map(([label, n]) => (
                <li key={label}><span style={{ width: `${f!.conversations ? (n / f!.conversations) * 100 : 0}%` }} />{label}: <b>{n}</b></li>
              ))}
            </ol>
          </div>
          <h2>By website</h2>
          <table className="table">
            <thead><tr><th>Website</th><th>Chats</th><th>Leads</th><th>Qualified</th><th>Rate</th><th>AI cost</th><th>Per qualified lead</th><th>Reply time</th></tr></thead>
            <tbody>
              {data.websites.map((w) => (
                <tr key={w.website}>
                  <td>{w.website}</td><td>{w.conversations}</td><td>{w.leads}</td><td>{w.qualified}</td>
                  <td>{pct(w.conversion_rate)}</td><td>{money(w.cost_usd)}</td>
                  <td>{w.cost_per_qualified_usd === null ? "—" : money(w.cost_per_qualified_usd)}</td>
                  <td>{w.avg_reply_ms === null ? "—" : `${(w.avg_reply_ms / 1000).toFixed(1)} s`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>By chat model</h2>
          <table className="table">
            <thead><tr><th>Model</th><th>Chats</th><th>Qualified</th><th>AI cost</th><th>Per qualified lead</th></tr></thead>
            <tbody>
              {data.models.map((m) => (
                <tr key={m.model}>
                  <td>{m.model} <span className="muted small">{m.provider}</span></td><td>{m.conversations}</td><td>{m.qualified}</td>
                  <td>{money(m.cost_usd)}</td><td>{m.cost_per_qualified_usd === null ? "—" : money(m.cost_per_qualified_usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">A chat counts toward the model that wrote most of its replies; its summaries, extraction and search costs count with it.</p>
        </>
      )}
    </>
  );
}

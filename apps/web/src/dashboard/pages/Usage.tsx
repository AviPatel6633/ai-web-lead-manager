import { money } from "../api";
import type { PageProps } from "../DashboardApp";
import { useApi } from "../useApi";

interface UsageData {
  byDay: Array<{ day: string; calls: number; cost_usd: number }>;
  // cached_share (10.1): how much of the prompt came from the prompt cache, 0 to 1.
  byTask: Array<{ task: string; calls: number; cost_usd: number; cached_share?: number }>;
  answerCache?: { answers: number; reused: number };
}

const TASKS: Record<string, string> = {
  chat: "Chat replies",
  summary: "Conversation summaries",
  extraction: "Lead extraction",
  lead_summary: "Lead briefs",
  embedding: "Reading documents and questions",
  rerank: "Ranking search results",
  moderation: "Safety checks",
  attachment: "Reading attachments",
  search_decision: "Deciding when to search",
  agent: "Team assistant",
};

interface Pct { count: number; p50: number | null; p95: number | null }
interface LatencyData {
  days: number;
  budget: { firstTokenMs: number; replyMs: number };
  firstToken: Pct & { withinBudget: boolean | null };
  reply: Pct & { withinBudget: boolean | null };
  fromCache: number;
}

const seconds = (ms: number | null) => (ms === null ? "–" : `${(ms / 1000).toFixed(1)} s`);

// 10.3: how long visitors waited this week, against the targets.
function Speed() {
  const { data } = useApi<LatencyData>("/api/app/latency?days=7");
  if (!data || data.reply.count === 0) return null;
  const row = (label: string, p: LatencyData["reply"], target: number) => (
    <tr>
      <td>{label}</td><td>{seconds(p.p50)}</td><td>{seconds(p.p95)}</td><td>{seconds(target)}</td>
      <td>{p.withinBudget === null ? "–" : p.withinBudget ? "On target" : "Slower than target"}</td>
    </tr>
  );
  return (
    <>
      <h2>Speed in the last {data.days} days</h2>
      <table className="table">
        <thead><tr><th>Wait</th><th>Typical</th><th>Slowest 5%</th><th>Target</th><th></th></tr></thead>
        <tbody>
          {row("First words of a reply", data.firstToken, data.budget.firstTokenMs)}
          {row("Whole reply", data.reply, data.budget.replyMs)}
        </tbody>
      </table>
    </>
  );
}

export function Usage(_: PageProps) {
  const { data, error } = useApi<UsageData>("/api/app/usage");
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const total = data.byTask.reduce((s, t) => s + t.cost_usd, 0);
  return (
    <>
      <h1>Usage this month</h1>
      <p>AI cost so far: <strong>{money(total)}</strong></p>
      {data.answerCache && data.answerCache.answers > 0 && (
        <p className="muted">
          Saved answers to common first questions: {data.answerCache.answers}, reused {data.answerCache.reused} times with no AI cost.
        </p>
      )}
      <Speed />
      <h2>By kind of work</h2>
      <table className="table">
        <thead><tr><th>Work</th><th>AI calls</th><th>Cost</th><th>Prompt from cache</th></tr></thead>
        <tbody>
          {data.byTask.map((t) => (
            <tr key={t.task}>
              <td>{TASKS[t.task] ?? t.task}</td><td>{t.calls}</td><td>{money(t.cost_usd)}</td>
              <td>{t.cached_share ? `${Math.round(t.cached_share * 100)}%` : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>By day</h2>
      <table className="table">
        <thead><tr><th>Day</th><th>AI calls</th><th>Cost</th></tr></thead>
        <tbody>
          {data.byDay.map((d) => (
            <tr key={d.day}><td>{new Date(d.day).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</td><td>{d.calls}</td><td>{money(d.cost_usd)}</td></tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

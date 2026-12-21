import { money } from "../api";
import type { PageProps } from "../DashboardApp";
import { useApi } from "../useApi";

interface OverviewData {
  month: { costUsd: number; conversations: number; leads: number; qualified: number; websites: number; documents: number };
  limits: { monthlyBudgetUsd: number | null; monthlyConversationLimit: number | null };
}

export function Overview({ me }: PageProps) {
  const { data, error } = useApi<OverviewData>("/api/app/overview");
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const { month, limits } = data;
  const budgetShare = limits.monthlyBudgetUsd ? Math.min(1, month.costUsd / limits.monthlyBudgetUsd) : null;
  return (
    <>
      <h1>{me.org!.name}</h1>
      <p className="muted">This month so far</p>
      <div className="stats">
        <Stat label="Conversations" value={month.conversations} of={limits.monthlyConversationLimit} />
        <Stat label="Leads" value={month.leads} />
        <Stat label="Qualified leads (score 60+)" value={month.qualified} />
        <Stat label="AI cost" value={money(month.costUsd)} of={limits.monthlyBudgetUsd === null ? null : money(limits.monthlyBudgetUsd)} />
      </div>
      {budgetShare !== null && (
        <div className="card">
          <div className="row-between">
            <strong>Monthly AI budget</strong>
            <span>{Math.round(budgetShare * 100)}% used</span>
          </div>
          <div className="meter" role="meter" aria-valuenow={Math.round(budgetShare * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Budget used">
            <span style={{ width: `${budgetShare * 100}%` }} className={budgetShare >= 0.9 ? "warn" : ""} />
          </div>
          {budgetShare >= 1 && <p className="error">The budget is used up, so the chat shows your contact details instead of replying.</p>}
        </div>
      )}
      <div className="card">
        <strong>Setup</strong>
        <ul className="checklist">
          <li className={month.websites > 0 ? "done" : ""}>Add a website and put the chat on it ({month.websites} so far)</li>
          <li className={month.documents > 0 ? "done" : ""}>Upload documents the assistant should answer from ({month.documents} ready)</li>
          <li>Fill in the business profile so replies sound like you</li>
        </ul>
      </div>
    </>
  );
}

function Stat({ label, value, of }: { label: string; value: number | string; of?: number | string | null }) {
  return (
    <div className="card stat">
      <span className="muted">{label}</span>
      <strong>{value}</strong>
      {of !== undefined && of !== null && <span className="muted">of {of}</span>}
    </div>
  );
}

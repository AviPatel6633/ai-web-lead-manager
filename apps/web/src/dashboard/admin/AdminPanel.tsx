// The super-admin panel (7.8): every organization, onboarding, limits and features.
import { useState, type FormEvent } from "react";
import { api, money, shortDate } from "../api";
import { useApi } from "../useApi";

interface Org {
  id: string;
  name: string;
  slug: string;
  active: boolean;
  features: Record<string, boolean>;
  monthly_budget_usd: string | null;
  monthly_conversation_limit: number | null;
  websites: number;
  members: number;
  month_cost_usd: number;
  month_conversations: number;
  created_at: string;
}

const FEATURE_LABELS: Record<string, string> = {
  knowledge: "Knowledge base",
  attachments: "Attachments",
  abTests: "A/B tests",
  agent: "Agent actions",
  webhooks: "Webhooks",
  crm: "CRM sync",
};

export function AdminPanel() {
  const { data, error, reload } = useApi<{ organizations: Org[] }>("/api/admin/orgs");
  const [form, setForm] = useState({ name: "", slug: "", ownerEmail: "", monthlyBudgetUsd: "" });
  const [result, setResult] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const res = await api<{ invite: { link: string } }>("/api/admin/orgs", {
        method: "POST",
        body: { ...form, monthlyBudgetUsd: form.monthlyBudgetUsd === "" ? null : Number(form.monthlyBudgetUsd) },
      });
      setResult(res.invite.link);
      setForm({ name: "", slug: "", ownerEmail: "", monthlyBudgetUsd: "" });
      await reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  async function patch(org: Org, body: Record<string, unknown>) {
    setMessage(null);
    try {
      await api(`/api/admin/orgs/${org.id}`, { method: "PATCH", body });
      await reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <h1>Super-admin</h1>
      <p className="muted">Every organization on this server. Changes apply to their next chat.</p>
      {error && <p className="error">{error}</p>}
      {message && <p className="error">{message}</p>}
      {data?.organizations.map((o) => (
        <div className="card" key={o.id}>
          <div className="row-between">
            <strong>{o.name} <span className="muted small">/{o.slug}</span></strong>
            <label className="inline">
              <input type="checkbox" checked={o.active} onChange={() => void patch(o, { active: !o.active })} /> Active
            </label>
          </div>
          <p className="muted small">
            {o.websites} websites · {o.members} members · this month {o.month_conversations} chats, {money(o.month_cost_usd)} · since {shortDate(o.created_at)}
          </p>
          <div className="row">
            <label className="inline">
              Budget $
              <input
                className="narrow"
                type="number"
                min={0}
                step="0.01"
                defaultValue={o.monthly_budget_usd ?? ""}
                placeholder="none"
                onBlur={(e) => void patch(o, { monthlyBudgetUsd: e.target.value === "" ? null : Number(e.target.value) })}
              />
            </label>
            <label className="inline">
              Chats a month
              <input
                className="narrow"
                type="number"
                min={0}
                defaultValue={o.monthly_conversation_limit ?? ""}
                placeholder="none"
                onBlur={(e) => void patch(o, { monthlyConversationLimit: e.target.value === "" ? null : Number(e.target.value) })}
              />
            </label>
          </div>
          <div className="row wrap">
            {Object.entries(o.features).map(([f, on]) => (
              <label className="inline" key={f}>
                <input type="checkbox" checked={on} onChange={() => void patch(o, { features: { [f]: !on } })} /> {FEATURE_LABELS[f] ?? f}
              </label>
            ))}
          </div>
        </div>
      ))}
      <form className="card form" onSubmit={create}>
        <strong>Add an organization</strong>
        <label>
          Name
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value, slug: form.slug || slugify(e.target.value) })} required />
        </label>
        <label>
          Short name for links (a-z, 0-9, -)
          <input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} pattern="[a-z0-9][a-z0-9-]{1,48}" required />
        </label>
        <label>
          Owner's email
          <input type="email" value={form.ownerEmail} onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })} required />
        </label>
        <label>
          Monthly AI budget in USD (optional)
          <input type="number" min={0} step="0.01" value={form.monthlyBudgetUsd} onChange={(e) => setForm({ ...form, monthlyBudgetUsd: e.target.value })} />
        </label>
        <button className="primary" type="submit">Create and get the owner's invite link</button>
        {result && <p className="small">Send this to the owner (valid 7 days, works once): <code className="snippet">{result}</code></p>}
      </form>
    </>
  );
}

export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 49);
}

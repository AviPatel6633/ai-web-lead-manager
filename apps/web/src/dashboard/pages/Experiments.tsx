// A/B tests of two prompt versions (8.7), read with their uncertainty.
import { useState, type FormEvent } from "react";
import { api, shortDate } from "../api";
import type { PageProps } from "../DashboardApp";
import { useApi } from "../useApi";

interface Experiment {
  id: string;
  name: string;
  variant_a: string;
  variant_b: string;
  split: number;
  status: "running" | "stopped";
  started_at: string;
  result: {
    a: { conversations: number; qualified: number; rate: number | null };
    b: { conversations: number; qualified: number; rate: number | null };
    difference: number | null;
    ci95: [number, number] | null;
    pValue: number | null;
    verdict: string;
  };
}

const pct = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(1)}%`);

export function Experiments({ can }: PageProps) {
  const { data, error, reload } = useApi<{ experiments: Experiment[]; promptVersions: string[] }>("/api/app/experiments");
  const [form, setForm] = useState({ name: "", variantA: "chat@v3", variantB: "chat@v3-contact-first" });
  const [message, setMessage] = useState<string | null>(null);

  async function start(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await api("/api/app/experiments", { method: "POST", body: { ...form, split: 0.5 } });
      setForm({ ...form, name: "" });
      await reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  if (error) return <p className="error">{error}</p>;
  return (
    <>
      <h1>A/B tests</h1>
      <p className="muted">Half of new chats get each prompt. The result is the share of chats that become qualified leads.</p>
      {data?.experiments.map((e) => (
        <div className="card" key={e.id}>
          <div className="row-between">
            <strong>{e.name}</strong>
            <span className={`badge ${e.status === "running" ? "ok" : ""}`}>{e.status} since {shortDate(e.started_at)}</span>
          </div>
          <table className="table compact">
            <thead><tr><th>Variant</th><th>Prompt</th><th>Chats</th><th>Qualified</th><th>Rate</th></tr></thead>
            <tbody>
              <tr><td>A</td><td>{e.variant_a}</td><td>{e.result.a.conversations}</td><td>{e.result.a.qualified}</td><td>{pct(e.result.a.rate)}</td></tr>
              <tr><td>B</td><td>{e.variant_b}</td><td>{e.result.b.conversations}</td><td>{e.result.b.qualified}</td><td>{pct(e.result.b.rate)}</td></tr>
            </tbody>
          </table>
          {e.result.ci95 && (
            <p className="small">
              B minus A: {pct(e.result.difference)} (95% range {pct(e.result.ci95[0])} to {pct(e.result.ci95[1])})
            </p>
          )}
          <p><b>{e.result.verdict}</b></p>
          {can("admin") && e.status === "running" && (
            <button onClick={() => void api(`/api/app/experiments/${e.id}/stop`, { method: "POST" }).then(reload)}>Stop test</button>
          )}
        </div>
      ))}
      {message && <p className="error">{message}</p>}
      {can("admin") && !data?.experiments.some((e) => e.status === "running") && (
        <form className="card form" onSubmit={start}>
          <strong>Start a test</strong>
          <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required placeholder="Ask for contact details first" /></label>
          <label>
            Prompt A
            <select value={form.variantA} onChange={(e) => setForm({ ...form, variantA: e.target.value })}>
              {data?.promptVersions.map((v) => <option key={v}>{v}</option>)}
            </select>
          </label>
          <label>
            Prompt B
            <select value={form.variantB} onChange={(e) => setForm({ ...form, variantB: e.target.value })}>
              {data?.promptVersions.map((v) => <option key={v}>{v}</option>)}
            </select>
          </label>
          <button className="primary" type="submit">Start</button>
        </form>
      )}
    </>
  );
}

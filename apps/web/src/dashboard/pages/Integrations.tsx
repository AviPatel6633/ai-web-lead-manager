// Integrations (9.7, 9.8): webhooks for new leads, and the HubSpot connection.
import { useState, type FormEvent } from "react";
import { api, shortDate } from "../api";
import type { PageProps } from "../DashboardApp";
import { useApi } from "../useApi";

interface Delivery {
  id: string;
  event: string;
  status: "pending" | "delivered" | "failed";
  attempts: number;
  response_status: number | null;
  last_error: string | null;
  created_at: string;
}
interface Webhook {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  deliveries: Delivery[];
}
interface HubSpotStatus {
  configured: boolean;
  connected: boolean;
  account_id?: string | null;
  created_at?: string;
}

export function Integrations({ me, can }: PageProps) {
  const features = me.org?.features ?? {};
  const result = new URLSearchParams(location.search).get("hubspot");
  return (
    <>
      <h1>Integrations</h1>
      {result === "connected" && <p className="muted">HubSpot is connected. New leads go there from now on.</p>}
      {result === "failed" && <p className="error">HubSpot didn't connect. Please try again.</p>}
      {features.crm ? <HubSpot canAdmin={can("admin")} /> : <p className="muted">CRM sync isn't switched on for your organization.</p>}
      {features.webhooks ? (can("admin") ? <Webhooks /> : <p className="muted">Admins manage webhooks.</p>) : <p className="muted">Webhooks aren't switched on for your organization.</p>}
    </>
  );
}

function HubSpot({ canAdmin }: { canAdmin: boolean }) {
  const { data, reload } = useApi<{ hubspot: HubSpotStatus }>("/api/app/integrations");
  const [message, setMessage] = useState<string | null>(null);
  const hs = data?.hubspot;

  async function connect() {
    setMessage(null);
    try {
      const { url } = await api<{ url: string }>("/api/app/integrations/hubspot/connect", { method: "POST" });
      location.assign(url);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="card">
      <div className="row-between">
        <strong>HubSpot</strong>
        <span className={`badge ${hs?.connected ? "ok" : ""}`}>{hs?.connected ? "Connected" : "Not connected"}</span>
      </div>
      <p className="muted small">New leads with an email or phone become HubSpot contacts, with a note of what they asked for.</p>
      {hs?.connected && <p className="small">Account {hs.account_id ?? "?"}, connected {hs.created_at ? shortDate(hs.created_at) : ""}.</p>}
      {hs && !hs.configured && <p className="muted small">HubSpot isn't set up on this server yet.</p>}
      {message && <p className="error">{message}</p>}
      {canAdmin && hs?.configured && (
        <div className="row">
          {!hs.connected && <button className="primary" onClick={() => void connect()}>Connect HubSpot</button>}
          {hs.connected && (
            <button onClick={() => void api("/api/app/integrations/hubspot", { method: "DELETE" }).then(reload)}>Disconnect</button>
          )}
        </div>
      )}
    </div>
  );
}

function Webhooks() {
  const { data, error, reload } = useApi<{ webhooks: Webhook[] }>("/api/app/webhooks");
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const made = await api<{ secret: string }>("/api/app/webhooks", { method: "POST", body: { url } });
      setSecret(made.secret);
      setUrl("");
      await reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  async function act(fn: () => Promise<unknown>) {
    setMessage(null);
    try {
      await fn();
      await reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <h2>Webhooks</h2>
      <p className="muted small">
        A signed POST for each new lead (event lead.created). Check the X-LeadManager-Signature header with your secret.
      </p>
      {error && <p className="error">{error}</p>}
      {message && <p className="error">{message}</p>}
      {data?.webhooks.map((w) => (
        <div className="card" key={w.id}>
          <div className="row-between">
            <code>{w.url}</code>
            <div className="row">
              <button onClick={() => void act(() => api(`/api/app/webhooks/${w.id}/test`, { method: "POST" }))}>Send test</button>
              <button className="link" onClick={() => void act(() => api(`/api/app/webhooks/${w.id}`, { method: "DELETE" }))}>Remove</button>
            </div>
          </div>
          <ul className="plain small">
            {w.deliveries.map((d) => (
              <li key={d.id}>
                {shortDate(d.created_at)} · {d.event} · {d.status}
                {d.response_status ? ` (HTTP ${d.response_status})` : ""}
                {d.last_error && d.status !== "delivered" ? ` · ${d.last_error}` : ""}
              </li>
            ))}
            {w.deliveries.length === 0 && <li className="muted">No deliveries yet.</li>}
          </ul>
        </div>
      ))}
      <form className="card form" onSubmit={add}>
        <label>
          Endpoint (https)
          <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/hooks/leads" required />
        </label>
        <button className="primary" type="submit">Add webhook</button>
        {secret && (
          <p className="small">
            Signing secret (shown once, keep it on your server): <code className="snippet">{secret}</code>
          </p>
        )}
      </form>
    </>
  );
}

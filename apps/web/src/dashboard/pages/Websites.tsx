import { useState, type FormEvent } from "react";
import { api } from "../api";
import type { PageProps } from "../DashboardApp";
import { useApi } from "../useApi";

interface Website {
  id: string;
  name: string;
  site_key: string;
  allowed_origins: string[];
  active: boolean;
  settings: Record<string, unknown>;
}

export function embedSnippet(siteKey: string, origin = location.origin): string {
  return `<script src="${origin}/widget.js" data-site-key="${siteKey}" async></script>`;
}

export function Websites({ can }: PageProps) {
  const { data, error, reload } = useApi<{ websites: Website[] }>("/api/app/websites");
  const [name, setName] = useState("");
  const [origins, setOrigins] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    try {
      const allowedOrigins = origins.split(/[\s,]+/).filter(Boolean);
      await api("/api/app/websites", { method: "POST", body: { name, allowedOrigins } });
      setName("");
      setOrigins("");
      await reload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  }

  async function toggle(w: Website) {
    await api(`/api/app/websites/${w.id}`, { method: "PATCH", body: { active: !w.active } });
    await reload();
  }

  return (
    <>
      <h1>Websites</h1>
      <p className="muted">Each website gets its own chat. Paste its line of code into the site's HTML, just before &lt;/body&gt;.</p>
      {error && <p className="error">{error}</p>}
      {data?.websites.length === 0 && <p className="muted">No websites yet.</p>}
      {data?.websites.map((w) => (
        <div className="card" key={w.id}>
          <div className="row-between">
            <strong>{w.name}</strong>
            <span className={`badge ${w.active ? "ok" : ""}`}>{w.active ? "Live" : "Paused"}</span>
          </div>
          <code className="snippet">{embedSnippet(w.site_key)}</code>
          <p className="muted small">
            Allowed sites: {w.allowed_origins.length ? w.allowed_origins.join(", ") : "any (add your domain to lock it)"}
          </p>
          {can("admin") && (
            <button onClick={() => void toggle(w)}>{w.active ? "Pause chat" : "Turn chat on"}</button>
          )}
        </div>
      ))}
      {can("admin") && (
        <form className="card form" onSubmit={add}>
          <strong>Add a website</strong>
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Bloom Dental" />
          </label>
          <label>
            Allowed sites (optional, space separated)
            <input value={origins} onChange={(e) => setOrigins(e.target.value)} placeholder="https://bloomdental.in" />
          </label>
          {formError && <p className="error">{formError}</p>}
          <button className="primary" type="submit">Add website</button>
        </form>
      )}
    </>
  );
}

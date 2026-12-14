// The admin page: clients, their leads and chats, settings, and the install snippet.
// Routes live in the URL hash (#/clients/<id>/leads), so the API serves one HTML file.
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { mountWidget } from "../widget/widget";
import {
  AdminError,
  admin,
  tokenStore,
  type Client,
  type ClientSettings,
  type ConversationDetail,
  type ConversationRow,
  type Lead,
  type LeadStatus,
} from "./api";

const money = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`;
const when = (iso: string) => new Date(iso).toLocaleString();

function useHash(): string {
  const [hash, setHash] = useState(() => location.hash.slice(1) || "/");
  useEffect(() => {
    const on = () => setHash(location.hash.slice(1) || "/");
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash;
}

function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    setError(null);
    load().then(setData, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(reload, [reload]);
  return { data, error, reload, setData };
}

export function AdminApp() {
  const [token, setToken] = useState(tokenStore.get());
  const [authError, setAuthError] = useState<string | null>(null);
  const hash = useHash();

  // Any 401 sends you back to the login form.
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      if (e.reason instanceof AdminError && e.reason.status === 401) {
        tokenStore.clear();
        setToken(null);
      }
    };
    addEventListener("unhandledrejection", onRejection);
    return () => removeEventListener("unhandledrejection", onRejection);
  }, []);

  if (!token) {
    return (
      <Login
        error={authError}
        onLogin={async (t) => {
          tokenStore.set(t);
          try {
            await admin.clients();
            setAuthError(null);
            setToken(t);
          } catch (e) {
            tokenStore.clear();
            setAuthError(e instanceof Error ? e.message : "Login failed");
          }
        }}
      />
    );
  }

  const parts = hash.split("/").filter(Boolean);
  let page: ReactNode;
  if (parts[0] === "clients" && parts[1] === "new") page = <NewClient />;
  else if (parts[0] === "clients" && parts[1]) page = <ClientPage id={parts[1]} tab={parts[2] ?? "leads"} />;
  else if (parts[0] === "conversations" && parts[1]) page = <ConversationPage id={parts[1]} />;
  else page = <ClientList />;

  return (
    <div className="admin">
      <header className="bar">
        <a href="#/" className="brand">AI Lead Agent · Admin</a>
        <nav>
          <a href="/demo" target="_blank" rel="noopener">Demo sites</a>
          <button
            type="button"
            className="link"
            onClick={() => {
              tokenStore.clear();
              setToken(null);
            }}
          >
            Log out
          </button>
        </nav>
      </header>
      <main>{page}</main>
    </div>
  );
}

function Login({ onLogin, error }: { onLogin: (t: string) => void; error: string | null }) {
  const [value, setValue] = useState("");
  return (
    <form
      className="login card"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onLogin(value.trim());
      }}
    >
      <h1>AI Lead Agent admin</h1>
      <p className="muted">Enter the ADMIN_TOKEN from apps/api/.env.</p>
      <input type="password" aria-label="Admin token" value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
      <button type="submit">Log in</button>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function ErrorBox({ error }: { error: string | null }) {
  return error ? <p className="error" role="alert">{error}</p> : null;
}

function ClientList() {
  const { data, error } = useLoad(admin.clients, []);
  return (
    <section>
      <div className="row between">
        <h1>Clients</h1>
        <a className="button" href="#/clients/new">New client</a>
      </div>
      <ErrorBox error={error} />
      {!data && !error && <p className="muted">Loading…</p>}
      {data && data.length === 0 && <p className="muted">No clients yet. Run <code>npm run seed</code> in apps/api for the demos.</p>}
      <div className="grid">
        {data?.map((c) => (
          <a key={c.id} className="card client" href={`#/clients/${c.id}/leads`}>
            <div className="row between">
              <strong>{c.name}</strong>
              {c.isDemo ? <span className="badge demo">Demo</span> : !c.active && <span className="badge off">Off</span>}
            </div>
            <div className="muted small">{c.siteKey}</div>
            <dl className="stats">
              <div><dt>New leads</dt><dd>{c.newLeadCount ?? 0}</dd></div>
              <div><dt>Leads</dt><dd>{c.leadCount ?? 0}</dd></div>
              <div><dt>Chats</dt><dd>{c.conversationCount ?? 0}</dd></div>
              <div><dt>AI this month</dt><dd>{money(c.monthSpendUsd ?? 0)} / ${c.monthlyBudgetUsd}</dd></div>
            </dl>
          </a>
        ))}
      </div>
    </section>
  );
}

function NewClient() {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      const c = await admin.createClient({ name });
      location.hash = `#/clients/${c.id}/settings`;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  return (
    <form className="card narrow" onSubmit={submit}>
      <h1>New client</h1>
      <label>
        Business name
        <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
      </label>
      <button type="submit">Create</button>
      <ErrorBox error={error} />
    </form>
  );
}

const TABS = [
  ["leads", "Leads"],
  ["chats", "Chats"],
  ["settings", "Settings"],
  ["install", "Install"],
] as const;

function ClientPage({ id, tab }: { id: string; tab: string }) {
  const { data: client, error, setData } = useLoad(() => admin.client(id), [id]);
  if (error) return <ErrorBox error={error} />;
  if (!client) return <p className="muted">Loading…</p>;
  return (
    <section>
      <p><a href="#/">← Clients</a></p>
      <div className="row between">
        <h1>{client.name}</h1>
        {client.isDemo && <span className="badge demo">Demo</span>}
      </div>
      <nav className="tabs">
        {TABS.map(([key, label]) => (
          <a key={key} href={`#/clients/${id}/${key}`} aria-current={tab === key ? "page" : undefined}>{label}</a>
        ))}
      </nav>
      {tab === "leads" && <LeadsTab client={client} />}
      {tab === "chats" && <ChatsTab client={client} />}
      {tab === "settings" && <SettingsTab client={client} onSaved={setData} />}
      {tab === "install" && <InstallTab client={client} />}
    </section>
  );
}

function IntentBadge({ intent }: { intent: Lead["intent"] }) {
  return <span className={`badge ${intent}`}>{intent}</span>;
}

function LeadsTab({ client }: { client: Client }) {
  const { data, error, setData } = useLoad(() => admin.leads(client.id), [client.id]);
  const [err, setErr] = useState<string | null>(null);
  async function setStatus(lead: Lead, status: LeadStatus) {
    try {
      const updated = await admin.setLeadStatus(lead.id, status);
      setData((data ?? []).map((l) => (l.id === lead.id ? { ...l, status: updated.status } : l)));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <div>
      <div className="row between">
        <p className="muted">Leads appear here a few seconds after a visitor shares their details.</p>
        <button
          type="button"
          className="secondary"
          onClick={() => admin.downloadCsv(client.id, `${client.siteKey}-leads.csv`).catch((e) => setErr(String(e)))}
        >
          Download CSV
        </button>
      </div>
      <ErrorBox error={error ?? err} />
      {data && data.length === 0 && <p className="muted">No leads yet.</p>}
      {data && data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>When</th><th>Score</th><th>Who</th><th>Contact</th><th>Need</th><th>Budget / timeline</th><th>Status</th><th /></tr>
            </thead>
            <tbody>
              {data.map((l) => (
                <tr key={l.id}>
                  <td className="small">{when(l.createdAt)}</td>
                  <td><strong>{l.score}</strong> <IntentBadge intent={l.intent} /></td>
                  <td>{l.name ?? "—"}{l.company && <div className="muted small">{l.company}</div>}</td>
                  <td className="small">{l.email && <div><a href={`mailto:${l.email}`}>{l.email}</a></div>}{l.phone && <div>{l.phone}</div>}</td>
                  <td className="small" title={l.summary}>{l.need ?? "—"}</td>
                  <td className="small">{[l.budget, l.timeline].filter(Boolean).join(" · ") || "—"}</td>
                  <td>
                    <select aria-label="Lead status" value={l.status} onChange={(e) => void setStatus(l, e.target.value as LeadStatus)}>
                      {(["new", "contacted", "won", "lost"] as const).map((s) => <option key={s}>{s}</option>)}
                    </select>
                  </td>
                  <td><a href={`#/conversations/${l.conversationId}`}>Chat</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ChatsTab({ client }: { client: Client }) {
  const { data, error } = useLoad<ConversationRow[]>(() => admin.conversations(client.id), [client.id]);
  return (
    <div>
      <ErrorBox error={error} />
      {data && data.length === 0 && <p className="muted">No chats yet.</p>}
      {data && data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Last message</th><th>First message</th><th>Messages</th><th>Lead</th><th>AI cost</th></tr></thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id}>
                  <td className="small"><a href={`#/conversations/${c.id}`}>{when(c.updatedAt)}</a></td>
                  <td className="small clip">{c.firstMessage ?? "—"}</td>
                  <td>{c.messageCount}</td>
                  <td>{c.leadScore !== null ? `${c.leadName ?? "Lead"} (${c.leadScore})` : "—"}</td>
                  <td className="small">{money(c.costUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ConversationPage({ id }: { id: string }) {
  const { data, error } = useLoad<ConversationDetail>(() => admin.conversation(id), [id]);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <p className="muted">Loading…</p>;
  const cost = data.calls.reduce((s, c) => s + c.costUsd, 0);
  const back = data.clientId ? `#/clients/${data.clientId}/chats` : "#/";
  async function remove() {
    if (!confirm("Delete this chat and its lead? This can't be undone.")) return;
    await admin.deleteConversation(id);
    location.hash = back;
  }
  return (
    <section>
      <p><a href={back}>← Chats</a></p>
      <h1>Conversation</h1>
      {data.pageUrl && <p className="muted small">Started on {data.pageUrl}</p>}
      <div className="split">
        <div className="card transcript">
          {data.messages.map((m, i) => (
            <div key={i} className={`bubble ${m.role}`}>
              <div>{m.content}</div>
              <div className="muted small">{when(m.createdAt)}</div>
            </div>
          ))}
        </div>
        <aside>
          <div className="card">
            <h2>Lead</h2>
            {data.lead ? (
              <dl className="facts">
                <dt>Score</dt><dd>{data.lead.score} <IntentBadge intent={data.lead.intent} /></dd>
                {(["name", "email", "phone", "company", "need", "budget", "timeline", "location"] as const).map((k) =>
                  data.lead![k] ? <Fact key={k} label={k} value={data.lead![k]!} /> : null,
                )}
                <dt>Summary</dt><dd>{data.lead.summary}</dd>
              </dl>
            ) : (
              <p className="muted">No lead yet: extraction runs once the visitor has written twice or shared contact details.</p>
            )}
          </div>
          <div className="card">
            <h2>Alerts</h2>
            {data.alerts.length === 0 ? <p className="muted">None sent.</p> : (
              <ul className="plain">{data.alerts.map((a, i) => <li key={i}><strong>{a.channel}</strong>: {a.status} <span className="muted small">{a.detail}</span></li>)}</ul>
            )}
          </div>
          <div className="card">
            <h2>AI cost {money(cost)}</h2>
            <ul className="plain small">
              {data.calls.map((c, i) => (
                <li key={i}>{c.task}: {c.inputTokens} in / {c.outputTokens} out, {money(c.costUsd)}, {c.latencyMs} ms</li>
              ))}
            </ul>
          </div>
          <button type="button" className="danger" onClick={() => void remove()}>Delete this chat</button>
        </aside>
      </div>
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label[0]!.toUpperCase() + label.slice(1)}</dt>
      <dd>{value}</dd>
    </>
  );
}

type Form = {
  name: string;
  siteKey: string;
  active: boolean;
  isDemo: boolean;
  monthlyBudgetUsd: string;
  alertEmails: string;
  allowedOrigins: string;
  sheetWebhookUrl: string;
  settings: ClientSettings & { questionsText: string; quickRepliesText: string };
};

function toForm(c: Client): Form {
  return {
    name: c.name,
    siteKey: c.siteKey,
    active: c.active,
    isDemo: c.isDemo,
    monthlyBudgetUsd: String(c.monthlyBudgetUsd),
    alertEmails: c.alertEmails.join(", "),
    allowedOrigins: c.allowedOrigins.join("\n"),
    sheetWebhookUrl: c.sheetWebhookUrl ?? "",
    settings: {
      ...c.settings,
      questionsText: c.settings.questions.join("\n"),
      quickRepliesText: (c.settings.quickReplies ?? []).join("\n"),
    },
  };
}

function SettingsTab({ client, onSaved }: { client: Client; onSaved: (c: Client) => void }) {
  const [form, setForm] = useState<Form>(() => toForm(client));
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setS = <K extends keyof Form["settings"]>(k: K, v: Form["settings"][K]) =>
    setForm((f) => ({ ...f, settings: { ...f.settings, [k]: v } }));

  async function save(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    setError(null);
    const { questionsText, quickRepliesText, ...settings } = form.settings;
    const lines = (t: string) => t.split("\n").map((q) => q.trim()).filter(Boolean);
    try {
      const saved = await admin.updateClient(client.id, {
        name: form.name,
        siteKey: form.siteKey,
        active: form.active,
        isDemo: form.isDemo,
        monthlyBudgetUsd: Number(form.monthlyBudgetUsd),
        alertEmails: form.alertEmails as unknown as string[],
        allowedOrigins: form.allowedOrigins as unknown as string[],
        sheetWebhookUrl: form.sheetWebhookUrl,
        settings: { ...settings, questions: lines(questionsText), quickReplies: lines(quickRepliesText) },
      });
      onSaved(saved);
      setForm(toForm(saved));
      setMsg("Saved. The chat uses the new settings from the next message.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function remove() {
    if (!confirm(`Delete ${client.name} with all its chats and leads? This can't be undone.`)) return;
    await admin.deleteClient(client.id);
    location.hash = "#/";
  }

  const text = (k: keyof ClientSettings, label: string, hint?: string, rows = 0) => (
    <label>
      {label}
      {rows ? (
        <textarea rows={rows} value={form.settings[k] as string} onChange={(e) => setS(k, e.target.value)} />
      ) : (
        <input value={form.settings[k] as string} onChange={(e) => setS(k, e.target.value)} />
      )}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );

  return (
    <form className="settings" onSubmit={save}>
      <fieldset className="card">
        <legend>Business</legend>
        <label>Business name<input value={form.name} onChange={(e) => set("name", e.target.value)} required /></label>
        <label>Site key<input value={form.siteKey} onChange={(e) => set("siteKey", e.target.value)} /><span className="hint">Public id in the script tag. Changing it breaks installed widgets.</span></label>
        {text("description", "What the business does", "One or two sentences the assistant can use.", 3)}
        <label className="check"><input type="checkbox" checked={form.active} onChange={(e) => set("active", e.target.checked)} /> Chat is on</label>
        <label className="check"><input type="checkbox" checked={form.isDemo} onChange={(e) => set("isDemo", e.target.checked)} /> Demo business (shows a demo label)</label>
      </fieldset>
      <fieldset className="card">
        <legend>Conversation</legend>
        {text("assistantName", "Assistant name")}
        {text("tone", "Tone", "e.g. warm and professional")}
        {text("greeting", "First message")}
        <label>
          Questions to ask, one per line, most important first
          <textarea rows={6} value={form.settings.questionsText} onChange={(e) => setS("questionsText", e.target.value)} />
        </label>
        <label>
          Quick replies, one per line (up to 4)
          <textarea rows={4} value={form.settings.quickRepliesText} onChange={(e) => setS("quickRepliesText", e.target.value)} />
          <span className="hint">Buttons under the first message, e.g. "How much does it cost?". Short is best (60 characters max).</span>
        </label>
        {text("callToAction", "Next step to suggest", "e.g. book a free 20-minute call")}
        {text("faq", "FAQ: the only facts the assistant may state (prices, hours, services, policies)", undefined, 10)}
      </fieldset>
      <fieldset className="card">
        <legend>Alerts and limits</legend>
        <label>Alert emails<input value={form.alertEmails} onChange={(e) => set("alertEmails", e.target.value)} placeholder="owner@business.com, sales@business.com" /></label>
        <label>Google Sheet webhook<input value={form.sheetWebhookUrl} onChange={(e) => set("sheetWebhookUrl", e.target.value)} placeholder="https://script.google.com/macros/s/.../exec" /><span className="hint">See docs/Google-Sheet-Alerts.md</span></label>
        <label>Monthly AI budget (USD)<input type="number" min="0" step="0.5" value={form.monthlyBudgetUsd} onChange={(e) => set("monthlyBudgetUsd", e.target.value)} /></label>
        {text("fallbackContact", "Contact shown when the chat is paused", "e.g. Call us on ...")}
      </fieldset>
      <fieldset className="card">
        <legend>Look and privacy</legend>
        <label>Colour<input type="color" value={form.settings.primaryColor} onChange={(e) => setS("primaryColor", e.target.value)} /></label>
        {text("launcherText", "Button text")}
        {text("privacyNote", "Privacy note under the chat", undefined, 2)}
        {text("privacyUrl", "Privacy policy link")}
        <label>
          Websites allowed to show the chat, one per line
          <textarea rows={3} value={form.allowedOrigins} onChange={(e) => set("allowedOrigins", e.target.value)} placeholder="https://www.business.com" />
          <span className="hint">Empty = any website. Set this before going live so nobody else can use this client's budget.</span>
        </label>
      </fieldset>
      <div className="row">
        <button type="submit">Save</button>
        {msg && <span className="ok">{msg}</span>}
      </div>
      <ErrorBox error={error} />
      <hr />
      <button type="button" className="danger" onClick={() => void remove()}>Delete client</button>
    </form>
  );
}

function InstallTab({ client }: { client: Client }) {
  const snippet = `<script src="${location.origin}/widget.js" data-site-key="${client.siteKey}" async></script>`;
  const [copied, setCopied] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  async function preview() {
    if (previewing) return;
    setPreviewing(true);
    document.querySelector(`[data-ai-lead-agent]`)?.remove();
    await mountWidget({ siteKey: client.siteKey, apiBase: location.origin, open: true });
  }
  return (
    <div className="card">
      <h2>Add the chat to a website</h2>
      <p>Paste this line just before <code>&lt;/body&gt;</code> on every page (or in the site builder's "custom code" box):</p>
      <pre className="snippet">{snippet}</pre>
      <div className="row">
        <button type="button" onClick={() => navigator.clipboard.writeText(snippet).then(() => setCopied(true))}>
          {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" className="secondary" onClick={() => void preview()} disabled={previewing}>
          Preview the chat here
        </button>
      </div>
      <p className="muted small">
        WordPress: Appearance → Theme File Editor → footer.php, or a "header and footer scripts" plugin. Wix: Settings →
        Custom code. Squarespace: Settings → Advanced → Code injection → Footer. Shopify: Online Store → Themes → Edit code →
        theme.liquid.
      </p>
    </div>
  );
}

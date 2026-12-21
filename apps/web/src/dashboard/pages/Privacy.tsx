import { useState, type FormEvent } from "react";
import { api, shortDate } from "../api";
import type { PageProps } from "../DashboardApp";
import { navigate } from "../router";
import { useApi } from "../useApi";

// 11.8: delete one chat from the conversation page.
export function DeleteConversation({ id }: { id: string }) {
  const [error, setError] = useState<string | null>(null);
  async function erase() {
    if (!window.confirm("Delete this chat, its lead, notes and attached files for good? Copies already sent to your CRM or webhooks are not deleted.")) return;
    try {
      await api(`/api/app/conversations/${id}`, { method: "DELETE" });
      navigate("/app/leads");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  return (
    <p>
      <button className="danger" type="button" onClick={erase}>Delete this chat and its lead</button>
      {error && <span className="error"> {error}</span>}
    </p>
  );
}

interface PrivacyData {
  retentionDays: number | null;
  defaultRetentionDays: number;
  erasures: Array<{ reason: string; conversations: number; leads: number; files: number; created_at: string }>;
}

const REASONS: Record<string, string> = {
  request: "A person asked to be erased",
  conversation: "A chat was deleted",
  retention: "Older than the retention period",
};

// 11.8: Settings > Privacy: how long chats are kept, erasing a person, and the log.
export function PrivacySettings({ can }: Pick<PageProps, "can">) {
  const { data, reload } = useApi<PrivacyData>("/api/app/privacy");
  const [days, setDays] = useState("");
  const [email, setEmail] = useState("");
  const [preview, setPreview] = useState<{ conversations: number; leads: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const isAdmin = can("admin");
  if (!data) return null;

  async function saveDays(e: FormEvent) {
    e.preventDefault();
    const n = Number(days);
    if (!Number.isInteger(n) || n < 30 || n > 3650) {
      setMessage("Choose between 30 and 3650 days.");
      return;
    }
    await api("/api/app/settings", { method: "PATCH", body: { settings: { retentionDays: n } } });
    setMessage(`Chats are now kept for ${n} days after their last message.`);
    setDays("");
    await reload();
  }

  async function find(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      setPreview(await api("/api/app/privacy/erase", { method: "POST", body: { email } }));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  async function erase() {
    const done = await api<{ conversations: number; leads: number }>("/api/app/privacy/erase", { method: "POST", body: { email, confirm: true } });
    setMessage(`Erased ${done.conversations} chats and ${done.leads} leads for ${email}.`);
    setPreview(null);
    setEmail("");
    await reload();
  }

  const keep = data.retentionDays ?? data.defaultRetentionDays;
  return (
    <>
      <h2>Privacy</h2>
      <div className="card">
        <p>
          Chats, their leads and attached files are deleted <strong>{keep} days</strong> after the last message
          {data.retentionDays === null && " (the default)"}.
        </p>
        {isAdmin && (
          <form className="form inline" onSubmit={saveDays}>
            <label>
              Keep chats for (days)
              <input type="number" min={30} max={3650} value={days} onChange={(e) => setDays(e.target.value)} placeholder={String(keep)} />
            </label>
            <button type="submit">Save</button>
          </form>
        )}
      </div>
      {isAdmin && (
        <div className="card">
          <p>
            When someone asks you to delete their data, enter the email they used. Their chats, leads, drafts and files are
            erased here; copies already sent to your CRM, webhooks or inbox must be deleted there.
          </p>
          <form className="form inline" onSubmit={find}>
            <label>
              Their email
              <input type="email" value={email} onChange={(e) => { setEmail(e.target.value); setPreview(null); }} required />
            </label>
            <button type="submit">Find their data</button>
          </form>
          {preview && (
            <p>
              Found {preview.conversations} chats and {preview.leads} leads.{" "}
              {preview.conversations > 0 && <button className="danger" type="button" onClick={erase}>Erase them for good</button>}
            </p>
          )}
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {data.erasures.length > 0 && (
        <table className="table">
          <thead><tr><th>When</th><th>Why</th><th>Chats</th><th>Leads</th><th>Files</th></tr></thead>
          <tbody>
            {data.erasures.map((e, i) => (
              <tr key={i}><td>{shortDate(e.created_at)}</td><td>{REASONS[e.reason] ?? e.reason}</td><td>{e.conversations}</td><td>{e.leads}</td><td>{e.files}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

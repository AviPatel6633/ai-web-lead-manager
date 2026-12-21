import { useState, type FormEvent } from "react";
import { api, shortDate, type Role } from "../api";
import type { PageProps } from "../DashboardApp";
import { useApi } from "../useApi";

interface TeamData {
  members: Array<{ id: string; email: string; name: string; role: Role; last_login_at: string | null }>;
  invites: Array<{ id: string; email: string; role: Role; expires_at: string }>;
}

const ROLE_HELP: Record<Role, string> = {
  owner: "everything, including roles",
  admin: "websites, documents, profile, invites",
  member: "works with leads",
  viewer: "reads only",
};

export function Team({ me, can }: PageProps) {
  const { data, error, reload } = useApi<TeamData>("/api/app/team");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [link, setLink] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function invite(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const res = await api<{ link: string }>("/api/app/team/invites", { method: "POST", body: { email, role } });
      setLink(res.link);
      setEmail("");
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
      <h1>Team</h1>
      {error && <p className="error">{error}</p>}
      {message && <p className="error">{message}</p>}
      <table className="table">
        <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Last sign-in</th><th /></tr></thead>
        <tbody>
          {data?.members.map((m) => (
            <tr key={m.id}>
              <td>{m.name || "—"}</td>
              <td>{m.email}</td>
              <td>
                {can("owner") && m.id !== me.user.id ? (
                  <select aria-label={`Role of ${m.email}`} value={m.role} onChange={(e) => void act(() => api(`/api/app/team/${m.id}`, { method: "PATCH", body: { role: e.target.value } }))}>
                    {(["owner", "admin", "member", "viewer"] as Role[]).map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                ) : m.role}
              </td>
              <td>{m.last_login_at ? shortDate(m.last_login_at) : "never"}</td>
              <td>
                {can("admin") && m.id !== me.user.id && (
                  <button className="link" onClick={() => void act(() => api(`/api/app/team/${m.id}`, { method: "DELETE" }))}>Remove</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data && data.invites.length > 0 && (
        <>
          <h2>Waiting to join</h2>
          <ul className="plain">
            {data.invites.map((i) => (
              <li key={i.id}>
                {i.email} as {i.role}, link valid until {shortDate(i.expires_at)}{" "}
                {can("admin") && <button className="link" onClick={() => void act(() => api(`/api/app/team/invites/${i.id}`, { method: "DELETE" }))}>Cancel</button>}
              </li>
            ))}
          </ul>
        </>
      )}
      {can("admin") && (
        <form className="card form" onSubmit={invite}>
          <strong>Invite someone</strong>
          <label>
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label>
            Role
            <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {(["owner", "admin", "member", "viewer"] as Role[]).filter((r) => r !== "owner" || can("owner")).map((r) => (
                <option key={r} value={r}>{r}: {ROLE_HELP[r]}</option>
              ))}
            </select>
          </label>
          <button className="primary" type="submit">Create invite link</button>
          {link && (
            <p className="small">
              Send this link to them (valid for 7 days, works once): <code className="snippet">{link}</code>
            </p>
          )}
        </form>
      )}
    </>
  );
}

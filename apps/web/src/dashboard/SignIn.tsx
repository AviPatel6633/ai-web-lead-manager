// Sign-in and accepting an invite (7.1, 7.8).
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "./api";
import { navigate } from "./router";

export function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/login", { method: "POST", body: { email, password } });
      onSignedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <form className="card auth-card" onSubmit={submit}>
        <h1>Sign in</h1>
        <p className="muted">AI Web Lead Manager</p>
        <label>
          Email
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label>
          Password
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}

interface InviteInfo {
  email: string;
  orgName: string;
  role: string;
  hasAccount: boolean;
}

export function AcceptInvite({ token }: { token: string }) {
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<InviteInfo>(`/api/auth/invites/${encodeURIComponent(token)}`)
      .then(setInfo)
      .catch((err: ApiError) => setError(err.message));
  }, [token]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/api/auth/invites/${encodeURIComponent(token)}/accept`, { method: "POST", body: { name, password } });
      navigate("/app", true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <form className="card auth-card" onSubmit={submit}>
        <h1>Join {info?.orgName ?? "your team"}</h1>
        {info && (
          <p className="muted">
            {info.email} is invited as {info.role}.{" "}
            {info.hasAccount ? "Enter your current password to join." : "Choose a password to finish."}
          </p>
        )}
        {info && !info.hasAccount && (
          <label>
            Your name
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </label>
        )}
        {info && (
          <label>
            Password
            <input
              type="password"
              autoComplete={info.hasAccount ? "current-password" : "new-password"}
              minLength={info.hasAccount ? undefined : 10}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {info && (
          <button className="primary" type="submit" disabled={busy}>
            {busy ? "Joining…" : "Join"}
          </button>
        )}
      </form>
    </main>
  );
}

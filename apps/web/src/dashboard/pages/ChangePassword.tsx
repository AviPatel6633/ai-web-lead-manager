import { useState, type FormEvent } from "react";
import { api } from "../api";

// 11.7: change your own password (signs out your other sessions).
export function ChangePassword() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await api("/api/auth/password", { method: "POST", body: { current, next } });
      setCurrent("");
      setNext("");
      setMessage("Password changed. Your other sessions were signed out.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <h2>Your password</h2>
      <form className="card form" onSubmit={submit}>
        <label>
          Current password
          <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </label>
        <label>
          New password (at least 10 characters)
          <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} minLength={10} required />
        </label>
        <button className="primary" type="submit">Change password</button>
        {message && <p role="status">{message}</p>}
      </form>
    </>
  );
}

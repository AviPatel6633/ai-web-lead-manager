import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import type { PageProps } from "../DashboardApp";
import { useApi } from "../useApi";
import { ChangePassword } from "./ChangePassword";
import { PrivacySettings } from "./Privacy";

interface Business {
  about?: string;
  tone?: string;
  questions?: string[];
  products?: string;
  fallbackContact?: string;
  avoid?: string;
}
interface SettingsData {
  name: string;
  settings: Business;
  features: Record<string, boolean>;
}

export function Settings({ can }: PageProps) {
  const { data, error, reload } = useApi<SettingsData>("/api/app/settings");
  const [form, setForm] = useState<Business & { name: string; questionsText: string }>({ name: "", questionsText: "" });
  const [saved, setSaved] = useState<string | null>(null);
  const readOnly = !can("admin");

  useEffect(() => {
    if (data) setForm({ ...data.settings, name: data.name, questionsText: (data.settings.questions ?? []).join("\n") });
  }, [data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaved(null);
    try {
      const { name, questionsText, ...rest } = form;
      await api("/api/app/settings", {
        method: "PATCH",
        body: { name, settings: { ...rest, questions: questionsText.split("\n").map((q) => q.trim()).filter(Boolean) } },
      });
      setSaved("Saved. New chats use it right away.");
      await reload();
    } catch (err) {
      setSaved(err instanceof Error ? err.message : String(err));
    }
  }

  const field = (key: keyof Business) => ({
    value: (form[key] as string | undefined) ?? "",
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
    disabled: readOnly,
  });

  if (error) return <p className="error">{error}</p>;
  return (
    <>
      <h1>Business profile</h1>
      <p className="muted">The assistant uses this in every chat. A website can override the tone and questions.</p>
      <form className="card form" onSubmit={save}>
        <label>
          Business name
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} disabled={readOnly} />
        </label>
        <label>
          What you do
          <textarea rows={3} {...field("about")} placeholder="A family dental clinic in Pune, open since 2012." />
        </label>
        <label>
          How the assistant should sound
          <input {...field("tone")} placeholder="Warm and simple, no jargon" />
        </label>
        <label>
          Questions to ask visitors (one per line)
          <textarea rows={3} value={form.questionsText} onChange={(e) => setForm({ ...form, questionsText: e.target.value })} disabled={readOnly} />
        </label>
        <label>
          Products or services with prices (one per line). Only these prices can be quoted.
          <textarea rows={5} {...field("products")} placeholder={"Cleaning: Rs 1,500\nWhitening: Rs 9,000"} />
        </label>
        <label>
          Things the assistant must never say or do
          <textarea rows={2} {...field("avoid")} placeholder="Medical diagnosis" />
        </label>
        <label>
          Contact shown when the chat is paused
          <input {...field("fallbackContact")} placeholder="Call 020 1234 5678" />
        </label>
        {saved && <p className="muted">{saved}</p>}
        {!readOnly && <button className="primary" type="submit">Save</button>}
      </form>
      <PrivacySettings can={can} />
      <ChangePassword />
    </>
  );
}

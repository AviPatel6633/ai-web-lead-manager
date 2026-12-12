// New-lead alerts: an email to the business and a row in their Google Sheet.
// Both are best effort: a failure is recorded in the alerts table and logged,
// and never breaks the chat.
import nodemailer from "nodemailer";
import type { Client } from "../clients/repository.js";
import type { Config } from "../config.js";
import type { Lead } from "../leads/repository.js";

export interface AlertResult {
  channel: "email" | "sheet";
  status: "sent" | "failed" | "skipped";
  detail: string;
}

export interface Alerter {
  send(client: Client | null, lead: Lead): Promise<AlertResult[]>;
}

function line(label: string, value: string | null): string {
  return value ? `${label}: ${value}` : "";
}

export function alertText(client: Client | null, lead: Lead, publicUrl?: string): { subject: string; text: string } {
  const who = lead.name ?? lead.email ?? lead.phone ?? "A visitor";
  const subject = `New ${lead.intent} lead from your website chat: ${who}`;
  const text = [
    `New lead for ${client?.name ?? "the dev chat page"} (score ${lead.score}/100, ${lead.intent})`,
    "",
    lead.summary,
    "",
    line("Name", lead.name),
    line("Email", lead.email),
    line("Phone", lead.phone),
    line("Company", lead.company),
    line("Need", lead.need),
    line("Budget", lead.budget),
    line("Timeline", lead.timeline),
    line("Location", lead.location),
    line("Page", lead.pageUrl ?? null),
    "",
    publicUrl ? `Full conversation: ${publicUrl}/admin#/conversations/${lead.conversationId}` : "",
    "",
    "Sent by your AI Lead Agent. Reply to the visitor directly using the details above.",
  ]
    .filter((l, i, all) => l !== "" || all[i - 1] !== "")
    .join("\n");
  return { subject, text };
}

export function sheetRow(client: Client | null, lead: Lead) {
  return {
    createdAt: lead.createdAt,
    business: client?.name ?? "",
    name: lead.name ?? "",
    email: lead.email ?? "",
    phone: lead.phone ?? "",
    company: lead.company ?? "",
    need: lead.need ?? "",
    budget: lead.budget ?? "",
    timeline: lead.timeline ?? "",
    location: lead.location ?? "",
    intent: lead.intent,
    score: lead.score,
    summary: lead.summary,
    page: lead.pageUrl ?? "",
    conversationId: lead.conversationId,
  };
}

export function createAlerter(config: Config, fetchFn: typeof fetch = fetch): Alerter {
  const transport = config.smtp
    ? nodemailer.createTransport({
        host: config.smtp.host,
        port: config.smtp.port,
        secure: config.smtp.secure,
        auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
        connectionTimeout: 10_000,
      })
    : null;

  async function email(client: Client | null, lead: Lead): Promise<AlertResult> {
    const to = client?.alertEmails ?? [];
    if (to.length === 0) return { channel: "email", status: "skipped", detail: "no alert emails set" };
    const { subject, text } = alertText(client, lead, config.publicUrl);
    if (!transport || !config.smtp) {
      console.log(`[alert email, SMTP not set up] to ${to.join(", ")}\n${subject}\n${text}\n`);
      return { channel: "email", status: "skipped", detail: "SMTP not configured: printed in the API log" };
    }
    try {
      await transport.sendMail({ from: config.smtp.from, to, subject, text, replyTo: lead.email ?? undefined });
      return { channel: "email", status: "sent", detail: `to ${to.join(", ")}` };
    } catch (err) {
      console.error("Lead alert email failed:", err);
      return { channel: "email", status: "failed", detail: String((err as Error).message ?? err) };
    }
  }

  async function sheet(client: Client | null, lead: Lead): Promise<AlertResult> {
    const url = client?.sheetWebhookUrl;
    if (!url) return { channel: "sheet", status: "skipped", detail: "no Google Sheet set" };
    try {
      const res = await fetchFn(url, {
        method: "POST",
        // text/plain keeps Google Apps Script happy (no CORS preflight from servers anyway).
        headers: { "content-type": "text/plain;charset=utf-8" },
        body: JSON.stringify(sheetRow(client, lead)),
        redirect: "follow",
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return { channel: "sheet", status: "failed", detail: `HTTP ${res.status}` };
      return { channel: "sheet", status: "sent", detail: "row added" };
    } catch (err) {
      console.error("Lead alert to Google Sheet failed:", err);
      return { channel: "sheet", status: "failed", detail: String((err as Error).message ?? err) };
    }
  }

  return {
    async send(client, lead) {
      return Promise.all([email(client, lead), sheet(client, lead)]);
    },
  };
}

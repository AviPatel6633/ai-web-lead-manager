// Sending email (9.3). Only ever called after a person approves a draft.
// EMAIL_PROVIDER=log (default) records the email and sends nothing, for
// development; EMAIL_PROVIDER=resend sends through Resend's HTTP API.
import { redact } from "../security/redact.js";

export interface Email {
  to: string;
  subject: string;
  body: string;
  replyTo?: string;
}

export interface EmailSender {
  readonly name: string;
  send(email: Email): Promise<{ id: string }>;
}

export class LogSender implements EmailSender {
  readonly name = "log";
  async send(email: Email) {
    console.log(`[email not sent: EMAIL_PROVIDER=log] to ${redact(email.to)}: ${email.subject}`);
    return { id: `log-${Date.now()}` };
  }
}

export class ResendSender implements EmailSender {
  readonly name = "resend";
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(email: Email) {
    const res = await this.fetchFn("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: this.from,
        to: [email.to],
        subject: email.subject,
        text: email.body,
        ...(email.replyTo ? { reply_to: email.replyTo } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !body.id) throw new Error(`Resend refused the email (${res.status}): ${body.message ?? "no detail"}`);
    return { id: body.id };
  }
}

export function emailSender(
  config: { emailProvider?: string; emailFrom?: string; resendApiKey?: string },
  fetchFn?: typeof fetch,
): EmailSender {
  if (config.emailProvider === "resend") {
    if (!config.resendApiKey || !config.emailFrom) throw new Error("EMAIL_PROVIDER=resend needs RESEND_API_KEY and EMAIL_FROM");
    return new ResendSender(config.resendApiKey, config.emailFrom, fetchFn);
  }
  return new LogSender();
}

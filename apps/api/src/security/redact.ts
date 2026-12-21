// PII redaction before anything is logged (6.9). Messages are stored on
// purpose, but log lines travel further (terminals, log services, error
// trackers), so emails, phone numbers, card-like numbers and PAN-style ids are
// masked there. Same rules as services/ai/app/safety/pii.py.
import { format } from "node:util";

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const PAN = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
// 10+ digits with optional +, spaces, dashes or brackets: phones and card numbers.
const LONG_NUMBER = /(?<![\w])\+?\d[\d\s().-]{8,}\d(?![\w])/g;

export function redact(text: string): string {
  return text
    .replace(EMAIL, "[email]")
    .replace(PAN, "[id]")
    .replace(LONG_NUMBER, (m) => ((m.match(/\d/g)?.length ?? 0) >= 10 ? "[number]" : m));
}

type Method = "log" | "info" | "warn" | "error" | "debug";

// Wraps console's methods so every line is redacted after formatting.
// Called once at the top of server.ts and worker-main.ts.
export function installRedactingConsole(target: Console = console): void {
  const methods: Method[] = ["log", "info", "warn", "error", "debug"];
  for (const m of methods) {
    const original = target[m].bind(target);
    target[m] = (...args: unknown[]) => original(redact(format(...args)));
  }
}

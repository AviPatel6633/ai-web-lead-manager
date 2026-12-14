// The widget's calls to /api/widget/:siteKey/... on the agent's server.

export interface WidgetConfig {
  name: string;
  isDemo: boolean;
  active: boolean;
  assistantName: string;
  greeting: string;
  // Missing from servers older than this widget.
  quickReplies?: string[];
  primaryColor: string;
  launcherText: string;
  privacyNote: string;
  privacyUrl: string;
}

export interface WidgetMessage {
  role: "user" | "assistant";
  content: string;
}

export class WidgetError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly conversationId: string | null = null,
  ) {
    super(message);
  }
}

export const WIDGET_MESSAGES = {
  unavailable: "Sorry, I can't answer right now. Please try again in a minute.",
  busy: "You're sending messages quickly. Please wait a moment and try again.",
  paused: "Our chat assistant is taking a break.",
  tooLong: "That message is too long. Please shorten it.",
  unknown: "Something went wrong. Please try again.",
} as const;

function errorText(status: number, body: Record<string, unknown>): string {
  if (body.code === "budget" || body.code === "offline") {
    const contact = typeof body.fallbackContact === "string" && body.fallbackContact ? ` ${body.fallbackContact}` : "";
    return WIDGET_MESSAGES.paused + contact;
  }
  if (status === 429) return WIDGET_MESSAGES.busy;
  if (status === 422) return WIDGET_MESSAGES.tooLong;
  if (status >= 500) return WIDGET_MESSAGES.unavailable;
  return WIDGET_MESSAGES.unknown;
}

export function widgetApi(base: string, siteKey: string, fetchFn: typeof fetch = fetch) {
  const root = `${base}/api/widget/${encodeURIComponent(siteKey)}`;
  return {
    async config(): Promise<WidgetConfig> {
      const res = await fetchFn(`${root}/config`);
      if (!res.ok) throw new WidgetError(`config failed (${res.status})`, res.status);
      return (await res.json()) as WidgetConfig;
    },
    async messages(conversationId: string): Promise<WidgetMessage[] | null> {
      const res = await fetchFn(`${root}/conversations/${encodeURIComponent(conversationId)}/messages`);
      if (res.status === 404) return null;
      if (!res.ok) throw new WidgetError("load failed", res.status);
      const body = (await res.json()) as { messages: WidgetMessage[] };
      return body.messages.map(({ role, content }) => ({ role, content }));
    },
    async send(conversationId: string | null, message: string): Promise<{ conversationId: string; reply: string }> {
      let res: Response;
      try {
        res = await fetchFn(`${root}/chat`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ conversationId, message, pageUrl: location.href }),
          signal: AbortSignal.timeout(70_000),
        });
      } catch {
        throw new WidgetError(WIDGET_MESSAGES.unavailable, null);
      }
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const id = typeof body.conversationId === "string" ? body.conversationId : null;
        throw new WidgetError(errorText(res.status, body), res.status, id);
      }
      return body as unknown as { conversationId: string; reply: string };
    },
  };
}

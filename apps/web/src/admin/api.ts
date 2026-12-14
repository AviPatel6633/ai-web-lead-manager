// The admin page's calls to /api/admin. The token is kept in sessionStorage
// (gone when the tab closes) and sent as a Bearer header.

export interface ClientSettings {
  assistantName: string;
  tone: string;
  description: string;
  questions: string[];
  quickReplies: string[];
  faq: string;
  callToAction: string;
  greeting: string;
  primaryColor: string;
  launcherText: string;
  privacyNote: string;
  privacyUrl: string;
  fallbackContact: string;
}

export interface Client {
  id: string;
  siteKey: string;
  name: string;
  isDemo: boolean;
  active: boolean;
  settings: ClientSettings;
  allowedOrigins: string[];
  alertEmails: string[];
  sheetWebhookUrl: string | null;
  monthlyBudgetUsd: number;
  monthSpendUsd?: number;
  conversationCount?: number;
  leadCount?: number;
  newLeadCount?: number;
}

export type LeadStatus = "new" | "contacted" | "won" | "lost";

export interface Lead {
  id: string;
  conversationId: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  need: string | null;
  budget: string | null;
  timeline: string | null;
  location: string | null;
  intent: "hot" | "warm" | "cold";
  summary: string;
  score: number;
  status: LeadStatus;
  createdAt: string;
  pageUrl?: string | null;
}

export interface ConversationRow {
  id: string;
  createdAt: string;
  updatedAt: string;
  pageUrl: string | null;
  messageCount: number;
  firstMessage: string | null;
  costUsd: number;
  leadScore: number | null;
  leadName: string | null;
}

export interface ConversationDetail {
  conversationId: string;
  clientId: string | null;
  pageUrl: string | null;
  summary: string;
  messages: { role: "user" | "assistant"; content: string; createdAt: string }[];
  lead: Lead | null;
  alerts: { channel: string; status: string; detail: string; created_at: string }[];
  calls: { task: string; model: string; inputTokens: number; outputTokens: number; costUsd: number; latencyMs: number }[];
}

const TOKEN_KEY = "ailead:admin-token";

export const tokenStore = {
  get: () => sessionStorage.getItem(TOKEN_KEY),
  set: (t: string) => sessionStorage.setItem(TOKEN_KEY, t),
  clear: () => sessionStorage.removeItem(TOKEN_KEY),
};

export class AdminError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/admin${path}`, {
    ...init,
    headers: {
      ...(init.body ? { "content-type": "application/json" } : {}),
      authorization: `Bearer ${tokenStore.get() ?? ""}`,
      ...init.headers,
    },
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new AdminError((body as { detail?: string }).detail ?? `Request failed (${res.status})`, res.status);
  return body as T;
}

export const admin = {
  clients: () => call<{ clients: Client[] }>("/clients").then((r) => r.clients),
  client: (id: string) => call<{ client: Client }>(`/clients/${id}`).then((r) => r.client),
  createClient: (body: Partial<Client>) =>
    call<{ client: Client }>("/clients", { method: "POST", body: JSON.stringify(body) }).then((r) => r.client),
  updateClient: (id: string, body: Partial<Client>) =>
    call<{ client: Client }>(`/clients/${id}`, { method: "PUT", body: JSON.stringify(body) }).then((r) => r.client),
  deleteClient: (id: string) => call<void>(`/clients/${id}`, { method: "DELETE" }),
  leads: (clientId: string) => call<{ leads: Lead[] }>(`/clients/${clientId}/leads`).then((r) => r.leads),
  setLeadStatus: (id: string, status: LeadStatus) =>
    call<{ lead: Lead }>(`/leads/${id}`, { method: "PATCH", body: JSON.stringify({ status }) }).then((r) => r.lead),
  conversations: (clientId: string) =>
    call<{ conversations: ConversationRow[] }>(`/clients/${clientId}/conversations`).then((r) => r.conversations),
  conversation: (id: string) => call<ConversationDetail>(`/conversations/${id}`),
  deleteConversation: (id: string) => call<void>(`/conversations/${id}`, { method: "DELETE" }),
  async downloadCsv(clientId: string, fileName: string) {
    const res = await fetch(`/api/admin/clients/${clientId}/leads?format=csv`, {
      headers: { authorization: `Bearer ${tokenStore.get() ?? ""}` },
    });
    if (!res.ok) throw new AdminError("Download failed", res.status);
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  },
};

// The dashboard (7.8, 7.9) with a fake API.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DashboardApp } from "../src/dashboard/DashboardApp";
import { navigate } from "../src/dashboard/router";
import { embedSnippet } from "../src/dashboard/pages/Websites";
import { slugify } from "../src/dashboard/admin/AdminPanel";

const ME = {
  user: { id: "u1", email: "asha@bloom.example", name: "Asha", isSuperAdmin: false },
  org: { id: "o1", name: "Bloom Dental", slug: "bloom", features: { knowledge: true, attachments: true } },
  role: "owner",
  organizations: [{ id: "o1", name: "Bloom Dental", slug: "bloom", role: "owner" }],
};
const OVERVIEW = {
  month: { costUsd: 4.5, conversations: 12, leads: 5, qualified: 2, websites: 1, documents: 0 },
  limits: { monthlyBudgetUsd: 5, monthlyConversationLimit: null },
};

type Route = (init?: RequestInit) => [number, unknown];
function fakeApi(routes: Record<string, Route | [number, unknown]>) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    const r = routes[key];
    if (!r) return new Response(JSON.stringify({ detail: `no route ${key}` }), { status: 404 });
    const [status, body] = typeof r === "function" ? r(init) : r;
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

describe("dashboard", () => {
  it("asks a signed-out visitor to sign in, then shows the overview", async () => {
    let signedIn = false;
    const fn = fakeApi({
      "GET /api/auth/me": () => (signedIn ? [200, ME] : [401, { detail: "Please sign in" }]),
      "POST /api/auth/login": () => {
        signedIn = true;
        return [204, null];
      },
      "GET /api/app/overview": [200, OVERVIEW],
    });
    navigate("/app");
    render(<DashboardApp />);
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "asha@bloom.example" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Bloom Dental" })).toBeTruthy();
    expect(screen.getByText("90% used")).toBeTruthy();
    const login = fn.mock.calls.find((c) => c[0] === "/api/auth/login")!;
    expect((login[1] as RequestInit).headers).toMatchObject({ "x-requested-with": "lead-manager" });
  });

  it("hides changes from a viewer and the super-admin link from members", async () => {
    fakeApi({
      "GET /api/auth/me": [200, { ...ME, role: "viewer" }],
      "GET /api/app/websites": [200, { websites: [{ id: "w1", name: "Main site", site_key: "site_abc12345", allowed_origins: [], active: true, settings: {} }] }],
    });
    navigate("/app/websites");
    render(<DashboardApp />);
    expect(await screen.findByText("Main site")).toBeTruthy();
    expect(screen.queryByText("Add a website")).toBeNull();
    expect(screen.queryByText("Pause chat")).toBeNull();
    expect(screen.queryByText("Super-admin")).toBeNull();
  });

  it("shows the super-admin panel to super-admins", async () => {
    fakeApi({
      "GET /api/auth/me": [200, { ...ME, user: { ...ME.user, isSuperAdmin: true } }],
      "GET /api/admin/orgs": [200, { organizations: [] }],
    });
    navigate("/admin");
    render(<DashboardApp />);
    expect(await screen.findByRole("heading", { name: "Super-admin" })).toBeTruthy();
    expect(screen.getByText("Create and get the owner's invite link")).toBeTruthy();
  });

  it("builds the embed line and short names", () => {
    expect(embedSnippet("site_abc", "https://leads.example")).toBe(
      '<script src="https://leads.example/widget.js" data-site-key="site_abc" async></script>',
    );
    expect(slugify("Bloom Dental & Co.")).toBe("bloom-dental-co");
  });
});

describe("leads and analytics pages (8.1-8.3)", () => {
  it("lists leads, filters by status, and changes a status", async () => {
    const lead = { id: "l1", conversation_id: "6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6", name: "Asha", company: "Candle Co", email: null, phone: null, need: "online shop", budget: "2 lakh", timeline: null, intent: "high", score: 82, summary: "", status: "new", feedback: null, website: "Shop", created_at: "2026-12-20T10:00:00Z" };
    const fn = fakeApi({
      "GET /api/auth/me": [200, ME],
      "GET /api/app/leads": [200, { leads: [lead], total: 1 }],
      "GET /api/app/leads?status=won": [200, { leads: [], total: 0 }],
      "PATCH /api/app/leads/l1": [200, {}],
    });
    navigate("/app/leads");
    render(<DashboardApp />);
    expect(await screen.findByText("1 lead")).toBeTruthy();
    expect(screen.getByText("Candle Co")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Status of Asha"), { target: { value: "contacted" } });
    await screen.findByText("Candle Co");
    const patch = fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "PATCH")!;
    expect(JSON.parse(String((patch[1] as RequestInit).body))).toEqual({ status: "contacted" });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "won" } });
    expect(await screen.findByText("No leads match.")).toBeTruthy();
  });

  it("shows A/B tests only when the feature is on", async () => {
    fakeApi({ "GET /api/auth/me": [200, ME], "GET /api/app/overview": [200, OVERVIEW] });
    navigate("/app");
    render(<DashboardApp />);
    await screen.findByRole("heading", { name: "Bloom Dental" });
    expect(screen.queryByText("A/B tests")).toBeNull();
    expect(screen.getByText("Analytics")).toBeTruthy();
  });

  it("shows the conversation next to its lead, and saves a correction", async () => {
    const id = "6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6";
    const fn = fakeApi({
      "GET /api/auth/me": [200, ME],
      [`GET /api/app/conversations/${id}`]: [200, {
        conversation: { id, status: "ended", page_url: "https://bloom.example/prices", created_at: "2026-12-20T10:00:00Z", website: "Shop", variant: null },
        messages: [
          { id: "1", role: "user", content: "How much is cleaning?", citations: null, created_at: "" },
          { id: "2", role: "assistant", content: "Rs 1,500 [1].", citations: ["1"], created_at: "" },
        ],
        lead: { id: "l1", name: "Asha", budget: "2 lakh", score: 70, summary: "Wants cleaning", status: "new", notes: "", corrections: {}, feedback: null },
        sources: [{ id: "1", title: "Bloom FAQ", filename: "faq.md", heading: "Prices", excerpt: "Cleaning costs Rs 1,500." }],
        attachments: [], safety: [{ kind: "injection", created_at: "" }], calls: [], costUsd: 0.002,
      }],
      "PATCH /api/app/leads/l1": [200, {}],
    });
    navigate(`/app/leads/${id}`);
    render(<DashboardApp />);
    expect(await screen.findByText("How much is cleaning?")).toBeTruthy();
    expect(screen.getByText("Cleaning costs Rs 1,500.")).toBeTruthy();
    expect(screen.getByText("Tried to change the assistant's rules")).toBeTruthy();
    // Wait until the form has been filled from the lead, or the change can be overwritten.
    await screen.findByDisplayValue("2 lakh");
    fireEvent.change(screen.getByLabelText("budget"), { target: { value: "3 lakh" } });
    fireEvent.click(screen.getByText("Save corrections"));
    await screen.findByText(/Saved as a correction/);
    const patch = fn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "PATCH")!;
    expect(JSON.parse(String((patch[1] as RequestInit).body))).toEqual({ feedback: "bad", corrections: { budget: "3 lakh" } });
  });
});

describe("assistant page (9.3)", () => {
  it("asks, shows the answer, and approves an edited draft", async () => {
    const draft = { id: "a1", lead_name: "Asha", payload: { to: "asha@candle.example", subject: "Your shop", body: "Hi Asha..." }, status: "pending", error: null };
    let pending = [draft];
    const fn = fakeApi({
      "GET /api/auth/me": [200, { ...ME, org: { ...ME.org, features: { ...ME.org.features, agent: true } } }],
      "GET /api/app/agent/actions?status=pending": () => [200, { actions: pending }],
      "GET /api/app/agent/runs": [200, { runs: [] }],
      "POST /api/app/agent/runs": [201, { id: "r1", request: "Draft follow-ups", status: "done", answer: "One draft is waiting.", steps: [{ step: 1, tool_calls: [{ name: "search_leads" }] }], actions: [draft], created_at: "" }],
      "GET /api/app/agent/runs/r1": [200, { id: "r1", request: "Draft follow-ups", status: "done", answer: "One draft is waiting.", created_at: "" }],
      "POST /api/app/agent/actions/a1/approve": () => {
        pending = [];
        return [200, { status: "sent" }];
      },
    });
    navigate("/app/assistant");
    render(<DashboardApp />);
    expect(await screen.findByDisplayValue("Your shop")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Ask the assistant"), { target: { value: "Draft follow-ups" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByText("One draft is waiting.")).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue("Your shop"), { target: { value: "Your Candle Co shop" } });
    fireEvent.click(screen.getByText("Approve and send"));
    expect(await screen.findByText("Nothing waiting.")).toBeTruthy();
    const approve = fn.mock.calls.find((c) => String(c[0]).endsWith("/approve"))!;
    expect(JSON.parse(String((approve[1] as RequestInit).body))).toEqual({ subject: "Your Candle Co shop", body: "Hi Asha..." });
  });
});

describe("integrations page (9.7, 9.8)", () => {
  it("adds a webhook and shows its secret once", async () => {
    fakeApi({
      "GET /api/auth/me": [200, { ...ME, org: { ...ME.org, features: { webhooks: true, crm: true } } }],
      "GET /api/app/integrations": [200, { hubspot: { configured: true, connected: false } }],
      "GET /api/app/webhooks": [200, { webhooks: [] }],
      "POST /api/app/webhooks": [201, { id: "w1", secret: "whsec_abc" }],
    });
    navigate("/app/integrations");
    render(<DashboardApp />);
    expect(await screen.findByText("Connect HubSpot")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Endpoint (https)"), { target: { value: "https://hooks.example.com/x" } });
    fireEvent.click(screen.getByText("Add webhook"));
    expect(await screen.findByText("whsec_abc")).toBeTruthy();
  });
});

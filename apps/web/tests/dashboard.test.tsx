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

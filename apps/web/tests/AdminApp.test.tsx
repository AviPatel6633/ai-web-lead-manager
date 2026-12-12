import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AdminApp } from "../src/admin/AdminApp";

const CLIENT = {
  id: "c1", siteKey: "demo-law", name: "Harbor & Pine (demo)", isDemo: true, active: true, settings: {},
  allowedOrigins: [], alertEmails: [], sheetWebhookUrl: null, monthlyBudgetUsd: 5,
  monthSpendUsd: 0.0123, conversationCount: 4, leadCount: 2, newLeadCount: 1,
};

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  location.hash = "";
});

describe("admin page", () => {
  it("logs in with the token and lists clients with their numbers", async () => {
    const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>).authorization;
      if (auth !== "Bearer right-token-123456789") return new Response(JSON.stringify({ detail: "Wrong admin token" }), { status: 401 });
      return new Response(JSON.stringify({ clients: [CLIENT] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchFn);
    render(<AdminApp />);

    fireEvent.change(screen.getByLabelText("Admin token"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByText("Wrong admin token")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Admin token"), { target: { value: "right-token-123456789" } });
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByText("Harbor & Pine (demo)")).toBeTruthy();
    expect(screen.getByText("$0.0123 / $5")).toBeTruthy();
    expect(sessionStorage.getItem("ailead:admin-token")).toBe("right-token-123456789");
  });
});

// The customer dashboard (7.9): /app/*. Loads who is signed in, then shows the
// layout with the organization's pages. Super-admins also get /admin (7.8).
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, ROLE_RANK, type Me, type Role } from "./api";
import { Link, navigate, usePath } from "./router";
import { AcceptInvite, SignIn } from "./SignIn";
import { Overview } from "./pages/Overview";
import { Websites } from "./pages/Websites";
import { Knowledge } from "./pages/Knowledge";
import { Settings } from "./pages/Settings";
import { Team } from "./pages/Team";
import { Usage } from "./pages/Usage";
import { Leads } from "./pages/Leads";
import { Conversation } from "./pages/Conversation";
import { Analytics } from "./pages/Analytics";
import { Experiments } from "./pages/Experiments";
import { Assistant } from "./pages/Assistant";
import { Integrations } from "./pages/Integrations";
import { AdminPanel } from "./admin/AdminPanel";
import "./dashboard.css";

export interface PageProps {
  me: Me;
  can: (role: Role) => boolean;
}

const NAV: Array<{ path: string; label: string; page: (p: PageProps) => React.ReactNode; feature?: string }> = [
  { path: "/app", label: "Overview", page: (p) => <Overview {...p} /> },
  { path: "/app/leads", label: "Leads", page: (p) => <Leads {...p} /> },
  { path: "/app/analytics", label: "Analytics", page: (p) => <Analytics {...p} /> },
  { path: "/app/assistant", label: "Assistant", page: (p) => <Assistant {...p} />, feature: "agent" },
  { path: "/app/experiments", label: "A/B tests", page: (p) => <Experiments {...p} />, feature: "abTests" },
  { path: "/app/websites", label: "Websites", page: (p) => <Websites {...p} /> },
  { path: "/app/knowledge", label: "Knowledge base", page: (p) => <Knowledge {...p} /> },
  { path: "/app/settings", label: "Business profile", page: (p) => <Settings {...p} /> },
  { path: "/app/team", label: "Team", page: (p) => <Team {...p} /> },
  { path: "/app/integrations", label: "Integrations", page: (p) => <Integrations {...p} /> },
  { path: "/app/usage", label: "Usage", page: (p) => <Usage {...p} /> },
];

export function DashboardApp() {
  const path = usePath();
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<"loading" | "signed-out" | "ready" | "error">("loading");

  const load = useCallback(async () => {
    try {
      setMe(await api<Me>("/api/auth/me"));
      setState("ready");
    } catch (err) {
      setState(err instanceof ApiError && err.status === 401 ? "signed-out" : "error");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const invite = /^\/invite\/([\w-]+)$/.exec(path);
  if (invite) return <AcceptInvite token={invite[1]!} />;
  if (state === "loading") return <p className="center muted">Loading…</p>;
  if (state === "error") return <p className="center error">Can't reach the server. Please reload the page.</p>;
  if (state === "signed-out" || !me) {
    return (
      <SignIn
        onSignedIn={() => {
          if (path === "/login") navigate("/app", true);
          void load();
        }}
      />
    );
  }
  if (path === "/login") {
    navigate("/app", true);
    return null;
  }

  const can = (role: Role) => me.role !== null && ROLE_RANK[me.role] >= ROLE_RANK[role];
  const signOut = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    setMe(null);
    setState("signed-out");
    navigate("/login", true);
  };
  const switchOrg = async (orgId: string) => {
    await api("/api/auth/switch-org", { method: "POST", body: { orgId } });
    await load();
    navigate("/app");
  };

  const isAdminPage = path.startsWith("/admin");
  const nav = NAV.filter((n) => !n.feature || me.org?.features[n.feature]);
  const conversation = /^\/app\/leads\/([0-9a-f-]{36})$/.exec(path);
  const current = conversation
    ? { path: "/app/leads", label: "Leads", page: (p: PageProps) => <Conversation {...p} id={conversation[1]!} /> }
    : (nav.find((n) => n.path === path) ?? nav[0]!);

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">AI Web Lead Manager</div>
        {me.organizations.length > 1 ? (
          <select aria-label="Organization" value={me.org?.id ?? ""} onChange={(e) => void switchOrg(e.target.value)}>
            {me.organizations.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        ) : (
          <div className="org-name">{me.org?.name ?? "No organization"}</div>
        )}
        <nav>
          {me.org && nav.map((n) => (
            <Link key={n.path} to={n.path} className={!isAdminPage && n.path === current.path ? "active" : ""}>
              {n.label}
            </Link>
          ))}
          {me.user.isSuperAdmin && (
            <Link to="/admin" className={isAdminPage ? "active" : ""}>Super-admin</Link>
          )}
        </nav>
        <div className="who">
          <span title={me.user.email}>{me.user.name || me.user.email}</span>
          {me.role && <span className="badge">{me.role}</span>}
          <button className="link" onClick={() => void signOut()}>Sign out</button>
        </div>
      </aside>
      <main className="content">
        {isAdminPage && me.user.isSuperAdmin ? (
          <AdminPanel />
        ) : me.org ? (
          current.page({ me, can })
        ) : (
          <p className="muted">You aren't part of an organization yet. Ask its owner for an invite link.</p>
        )}
      </main>
    </div>
  );
}

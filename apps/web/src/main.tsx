import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { DashboardApp } from "./dashboard/DashboardApp";
import "./App.css";

// "/" is the internal test chat (development). The dashboard lives at /app,
// sign-in at /login, invite links at /invite/..., the super-admin panel at /admin.
const path = location.pathname;
const dashboard = /^\/(app|admin|login|invite)(\/|$)/.test(path);
if (!dashboard && import.meta.env.PROD) history.replaceState(null, "", "/app");

createRoot(document.getElementById("root")!).render(
  <StrictMode>{dashboard || import.meta.env.PROD ? <DashboardApp /> : <App />}</StrictMode>,
);

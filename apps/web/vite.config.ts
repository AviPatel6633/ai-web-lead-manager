/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

export default defineConfig(({ mode }) => {
  // apps/web/.env, found from this file's location rather than the current folder.
  // loadEnv only returns VITE_* variables. VITE_API_URL is read here in Node and
  // is not used by browser code, but any VITE_* value can be bundled, so no secrets.
  const env = loadEnv(mode, import.meta.dirname);
  return {
    envDir: import.meta.dirname,
    plugins: [react()],
    server: {
      port: 5173,
      // The browser calls /api on the Vite server, which forwards to apps/api.
      // Same origin, so no CORS setup is needed in development.
      proxy: {
        "/api": env.VITE_API_URL || "http://localhost:4000",
      },
    },
    build: {
      // Two pages: the dev chat page (index.html) and the admin page (admin.html).
      // public/demo/*.html are copied as they are; widget.js has its own build
      // (vite.widget.config.ts).
      rollupOptions: {
        input: {
          main: resolve(import.meta.dirname, "index.html"),
          admin: resolve(import.meta.dirname, "admin.html"),
        },
      },
    },
    test: {
      environment: "jsdom",
    },
  };
});

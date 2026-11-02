/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd());
  return {
    plugins: [react()],
    server: {
      port: 5173,
      // The browser calls /api on the Vite server, which forwards to apps/api.
      // Same origin, so no CORS setup is needed in development.
      proxy: {
        "/api": env.VITE_API_URL || "http://localhost:4000",
      },
    },
    test: {
      environment: "jsdom",
    },
  };
});

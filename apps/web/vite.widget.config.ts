// Builds the embeddable widget into dist/widget.js: one self-contained file
// (an IIFE) that any website can load with a <script> tag.
import { defineConfig } from "vite";

export default defineConfig({
  envDir: import.meta.dirname,
  build: {
    emptyOutDir: false,
    lib: {
      entry: "src/widget/index.ts",
      name: "AILeadAgent",
      formats: ["iife"],
      fileName: () => "widget.js",
    },
  },
});

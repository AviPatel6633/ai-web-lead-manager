// Entry point of widget.js: finds its own <script> tag and mounts the chat.
import { mountWidget } from "./widget";

const script = document.currentScript as HTMLScriptElement | null;

function start() {
  const siteKey = script?.dataset.siteKey;
  if (!script || !siteKey) {
    console.warn('[AI Web Lead Manager] add data-site-key="..." to the widget script tag');
    return;
  }
  const apiBase = (script.dataset.api || new URL(script.src).origin).replace(/\/+$/, "");
  void mountWidget({ siteKey, apiBase, open: script.dataset.open === "true" });
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
else start();

// 10.4 Load test: many visitors chatting at once through the widget's API.
//
// Run it against a test setup, never the live site (it creates real chats):
//   1. services/ai with LLM_PROVIDERS=fake (no key, no cost), or a real key for a short run
//   2. apps/api with RATE_LIMIT_PER_IP and RATE_LIMIT_PER_SITE raised (all virtual
//      visitors come from one IP), and a website whose site key you pass below
//   3. K6_NO_USAGE_REPORT=true k6 run -e BASE_URL=http://localhost:4000 -e SITE_KEY=<key> loadtest/chat.js
//      (K6_NO_USAGE_REPORT stops k6 from sending its own usage statistics to Grafana)
//
// Options: -e VUS=50 (visitors at the peak), -e DURATION=2m (time at the peak).
// After the run, the dashboard's Usage page (or GET /api/app/latency?days=1)
// shows the waits measured on the server, including the first words of each
// streamed reply, which k6 cannot see.
import http from "k6/http";
import { check, sleep } from "k6";
import { Trend } from "k6/metrics";

const BASE = __ENV.BASE_URL || "http://localhost:4000";
const KEY = __ENV.SITE_KEY;
const VUS = Number(__ENV.VUS || 50);
const DURATION = __ENV.DURATION || "2m";

const turn = new Trend("chat_turn_ms", true);

export const options = {
  scenarios: {
    visitors: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "30s", target: VUS },
        { duration: DURATION, target: VUS },
        { duration: "15s", target: 0 },
      ],
      gracefulRampDown: "30s",
    },
  },
  // The targets from docs/Phase-10-Design.md. k6 exits non-zero when one fails.
  thresholds: {
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"],
    "chat_turn_ms": ["p(95)<4000"],
    "http_req_duration{kind:config}": ["p(95)<300"],
  },
};

const VISITORS = [
  ["Hi, I need a website for my bakery.", "Around 1 lakh.", "Within a month.", "I'm Priya, priya@example.com"],
  ["Do you build online shops?", "About 200 products.", "Budget 2 lakh, before Diwali.", "Call me on 98765 43210"],
  ["What does a booking system cost?", "For a dental clinic with 3 doctors.", "Next month.", "Dr Shah, shah@example.com"],
];

export function setup() {
  if (!KEY) throw new Error("Pass the website's site key: -e SITE_KEY=...");
  const res = http.get(`${BASE}/api/public/${KEY}/config`);
  if (res.status !== 200) throw new Error(`Site key not found (${res.status}) at ${BASE}`);
}

export default function () {
  const script = VISITORS[(__VU + __ITER) % VISITORS.length];
  const cfg = http.get(`${BASE}/api/public/${KEY}/config`, { tags: { kind: "config" } });
  check(cfg, { "config 200": (r) => r.status === 200 });

  let conversationId = null;
  for (const [i, message] of script.entries()) {
    // Every other visitor uses the streaming endpoint, like the widget does.
    const path = (__VU % 2 === 0) ? "chat/stream" : "chat";
    const body = JSON.stringify(conversationId ? { message, conversationId } : { message });
    const res = http.post(`${BASE}/api/public/${KEY}/${path}`, body, {
      headers: { "content-type": "application/json" },
      tags: { kind: "chat" },
      timeout: "60s",
    });
    turn.add(res.timings.duration);
    const ok = check(res, {
      "chat 200": (r) => r.status === 200,
      "reply complete": (r) => (path === "chat" ? Boolean(r.json("reply")) : String(r.body).includes("event: done")),
    });
    if (!ok) {
      console.warn(`${path} turn ${i + 1}: HTTP ${res.status} ${String(res.body).slice(0, 160)}`);
      break;
    }
    if (i === 0) conversationId = path === "chat" ? res.json("conversationId") : idFromStream(String(res.body));
    sleep(1 + Math.random() * 2); // a visitor reads, then types
  }
}

function idFromStream(body) {
  const m = body.match(/"conversationId":"([0-9a-f-]{36})"/);
  return m ? m[1] : null;
}

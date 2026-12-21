# Website and CRM integration (12.4)

## 1. The chat on their website

The dashboard's Websites page shows the snippet for each website:

```html
<script src="https://<your domain>/widget.js" data-site-key="site_xxxxxxxxxxxxxxxxxxxxxxxx" async></script>
```

It loads the chat in a Shadow DOM, so the site's styles can't break it and it can't break the site. The website's address must be in its allowed origins, or the chat refuses to load there.

| Platform | Where the snippet goes |
|---|---|
| Plain HTML | before `</body>` on every page (or in the shared footer) |
| WordPress | a header and footer plugin (for example WPCode) > Footer, or the theme's `footer.php` before `</body>` |
| Shopify | Online Store > Themes > Edit code > `theme.liquid`, before `</body>` |
| Wix | Settings > Custom code > Add code > Body - end, all pages (needs a paid plan) |
| Squarespace | Settings > Advanced > Code injection > Footer |
| Google Tag Manager | a Custom HTML tag on All Pages (keep `async`) |

Check after adding: open the site on a phone, the launcher shows bottom right, a test message gets a reply, and the browser console has no errors.

A strict Content Security Policy on their site needs `script-src` and `connect-src` to allow your domain.

## 2. HubSpot

Needs `HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET`, `HUBSPOT_REDIRECT_URI` and `INTEGRATIONS_KEY` set on the server (a HubSpot developer app; `docs/PC-Run-Guide.md` has the steps). Then, in their dashboard: Integrations > Connect HubSpot, sign in to their HubSpot account and allow access. Each new lead with an email or phone becomes a HubSpot contact (an existing contact with the same email is updated instead). A new contact also gets a note with the score, the summary, the need, the budget and the timeline. Leads with neither an email nor a phone are skipped.

## 3. Any other system: webhooks

Integrations > Webhooks > Add: an `https://` address on their side. Each new lead is sent once as a POST with JSON:

```json
{
  "event": "lead.created",
  "created_at": "2026-12-21T10:00:00.000Z",
  "data": {
    "id": "…", "conversation_id": "…", "name": "Asha", "company": "Candle Co",
    "email": "asha@example.com", "phone": null, "need": "An online shop", "budget": "2 lakh",
    "timeline": "before Diwali", "intent": "high", "score": 85, "summary": "…",
    "status": "new", "website_id": "…", "website": "Main site", "page_url": "https://…", "created_at": "…"
  }
}
```

The `x-leadmanager-signature` header is `t=<unix time>,v1=<HMAC-SHA256 of "<t>.<raw body>" with the webhook's secret>`. Their receiver should check it and reject anything older than 5 minutes. Failed deliveries are retried (6 attempts with backoff); the Webhooks page shows each delivery.

Node:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

export function verify(secret, rawBody, header, now = Date.now() / 1000) {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=", 2)));
  if (!parts.t || !parts.v1 || Math.abs(now - Number(parts.t)) > 300) return false;
  const want = createHmac("sha256", secret).update(`${parts.t}.${rawBody}`).digest();
  const got = Buffer.from(parts.v1, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}
```

Python:

```python
import hashlib, hmac, time

def verify(secret: str, raw_body: bytes, header: str) -> bool:
    parts = dict(p.split("=", 1) for p in header.split(","))
    if "t" not in parts or "v1" not in parts or abs(time.time() - int(parts["t"])) > 300:
        return False
    want = hmac.new(secret.encode(), parts["t"].encode() + b"." + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(want, parts["v1"])
```

Use the raw request body as received, before any JSON parsing, or the signature won't match.

No code on their side? Zapier's or Make's "Catch webhook" trigger can receive it and pass the lead to Google Sheets, a CRM or WhatsApp (their signature check is skipped then, so keep the webhook address private).

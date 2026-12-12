# Google Sheet alerts

Each new lead can add a row to a Google Sheet the business owns. It takes about five minutes per client and needs no Google Cloud project or API keys: a small Apps Script attached to the sheet receives the lead.

## Set it up (once per client)

1. Create a Google Sheet (or open the client's). Name it, for example, "Website leads".
2. In the sheet: **Extensions → Apps Script**. Delete what's there and paste the script below. Save.
3. **Deploy → New deployment**. Type: **Web app**. Execute as: **Me**. Who has access: **Anyone**. Deploy, allow the permissions, and copy the **Web app URL** (it ends in `/exec`).
4. In the admin page, open the client → **Settings → Google Sheet webhook**, paste the URL, Save.
5. Test: chat on the client's site (or the demo page) and leave an email. A row appears within a minute, and the chat's page in the admin shows `sheet: sent`.

Treat the URL like a password: anyone who has it can add rows. If it leaks, make a new deployment and paste the new URL.

## The script

```javascript
// Receives one lead from the AI Lead Agent and adds it as a row.
const COLUMNS = ["createdAt", "business", "name", "email", "phone", "company", "need", "budget",
  "timeline", "location", "intent", "score", "summary", "page", "conversationId"];

function doPost(e) {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = book.getSheetByName("Leads") || book.insertSheet("Leads");
  if (sheet.getLastRow() === 0) sheet.appendRow(COLUMNS);
  const lead = JSON.parse(e.postData.contents);
  // A leading ' stops text like "=IMPORTXML(...)" from running as a formula.
  const row = COLUMNS.map((c) => {
    const v = lead[c] === undefined || lead[c] === null ? "" : String(lead[c]);
    return /^[=+\-@]/.test(v) ? "'" + v : v;
  });
  sheet.appendRow(row);
  return ContentService.createTextOutput(JSON.stringify({ ok: true }))
    .setMimeType(ContentService.MimeType.JSON);
}
```

## What gets sent

One JSON object per lead, sent once, when the visitor first shares an email or phone number: the columns above. Changing the script later needs **Deploy → Manage deployments → Edit → New version**, or the old version keeps running.

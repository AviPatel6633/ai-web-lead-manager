# Privacy: what is kept, for how long, and how it is deleted

- **Step:** 11.8 · **Date:** 21 Dec 2026 · branch `build/complete-product`
- **Not legal advice.** This describes what the software does. Before a paying business uses it, have the privacy policy and any data processing agreement reviewed by a lawyer who knows India's Digital Personal Data Protection Act, 2023 (DPDP Act) and, for visitors from Europe, the GDPR.

## Roles

- The **business** using the widget decides why visitor data is collected (to follow up on enquiries). Under the DPDP Act it is the *data fiduciary*; under the GDPR the *controller*.
- **This product** (whoever runs it) processes that data for the business: a *data processor*. The businesses' own team members are its users.

## What personal data is kept

| Data | Where | Why |
|---|---|---|
| Chat messages, including anything a visitor types (name, email, phone, budget) | `messages` | Answer the visitor and let the business follow up |
| Lead fields extracted from the chat, notes and corrections | `leads` | The lead list |
| Attached pictures and PDFs, and the text read from them | `attachments`, the uploads folder | The visitor sent them to explain their need |
| Drafted and sent follow-up emails | `agent_actions`, `outbox` | The approval step and a record of what was sent |
| Webhook payloads (lead fields) | `webhook_deliveries` | Retries and the delivery log |
| Team members' names, emails, hashed passwords, sessions | `users`, `sessions` | Sign-in |
| Cost and speed of each AI call (numbers only) | `llm_calls` | Budgets and the Usage page |
| Logs | container logs / CloudWatch (30 days) | Running the service; emails and phone numbers are masked (6.9) |

Sent elsewhere, only to do the job: the AI providers (Anthropic, and OpenAI or Voyage if configured) receive chat text to write replies and embeddings; Resend sends approved emails; HubSpot and webhook receivers get lead fields when the business connects them. On AWS everything is stored in `ap-south-1` (Mumbai).

## How long

- **Chats** (with their lead, attachments, drafts, webhook payloads): erased automatically **365 days after the last message** by default (`DATA_RETENTION_DAYS`). Each business can choose 30 to 3,650 days in Settings > Privacy. The worker sweeps once a day and records each sweep in `erasures`.
- **Cost records** stay (they hold no personal data), unlinked from the erased chat.
- **Backups** keep erased data until they expire: 14 days by default (`BACKUP_KEEP_DAYS`, RDS `db_backup_days`). Say so in the privacy policy.
- **Logs**: 30 days on AWS; on one server, Docker keeps 100 MB per service.

## How a person's data is deleted

| Who asks | What to do |
|---|---|
| A visitor asks the business to delete their data | Settings > Privacy > "Their email" > Find > Erase. It finds chats where they gave that email as a lead or typed it, and erases those chats completely |
| The business wants one chat gone | The conversation page > "Delete this chat and its lead" (admin role) |
| A team member leaves | Team page > Remove: their access to the business ends at once. Their account (name, email) remains, because past approvals point to it |
| A business stops using the product | The super-admin deletes the organization (`DELETE /api/admin/orgs/:id` with `{"confirm": "<slug>"}`): everything of theirs, and their files, is removed |

Each erasure is recorded in `erasures` with when, why, who, and counts. For a request by email, only a SHA-256 hash of the email is kept, so a repeat request can be matched without keeping the address. The dashboard reminds the admin that copies already sent to their CRM, webhooks or inbox must be deleted there.

Proof: `apps/api/tests/db/privacy.test.ts`.

## What a business must still do

- Publish a privacy notice and link it from the widget (Websites > privacy link; the widget shows "This chat is answered by an AI assistant. Messages are saved so the team can follow up." by default). A template is in `docs/templates/Privacy-Policy-Template.md`.
- Answer access and correction requests: the conversation page shows everything kept about one chat.
- Delete copies in their own systems when they erase someone here.

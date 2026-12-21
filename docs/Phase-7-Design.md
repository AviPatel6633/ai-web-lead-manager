# Phase 7 design: sign-in and organizations

- **Steps:** 7.0, 7.1 · **Date:** 21 Dec 2026 · written on `build/complete-product`
- **Goal:** many businesses (organizations) use one server, each sees only its own data, and each tunes its own assistant.

## Sign-in choice (7.1)

| Option | For | Against |
|---|---|---|
| Hosted auth (Clerk, Auth0, Cognito) | Social login, MFA and password resets out of the box | A monthly bill per user, another vendor holding customer accounts, a network call on every request |
| **Own email + password with server sessions** (chosen) | No vendor, works offline and in tests, sessions can be ended at once | Password resets and MFA are ours to build (later) |
| JWT in the browser | No session table | Can't be revoked before it expires; easy to store unsafely |

| Decision | Choice | Why |
|---|---|---|
| A1 Password hashing | scrypt from Node's own `crypto` (N=2^15, r=8, p=1, 16-byte salt); parameters stored in the hash string | No native module to build on Windows; can be made slower later without breaking old hashes |
| A2 Sessions | random 32-byte token in an `HttpOnly; SameSite=Lax` cookie (`Secure` in production), only its SHA-256 stored in `sessions`, 30 days | A leaked table can't be replayed; signing out deletes the row |
| A3 CSRF | every request that changes data must send `X-Requested-With: lead-manager` | Browsers can't add a custom header cross-site without a CORS preflight, and these routes allow none |
| A4 Guessing | 20 sign-in tries per IP and 8 per email in 10 minutes; a wrong email takes as long as a wrong password and gets the same message | No hint about which emails have accounts |
| A5 Onboarding | the super-admin creates an organization and gets a one-time invite link (7 days) for its owner; owners and admins invite their team the same way | No public sign-up, so nobody can create accounts to spend the AI budget. Emails aren't sent yet: the link is copied by hand |
| A6 First super-admin | `npm run create-admin -- you@example.com "Name"` | No default password anywhere |

## Tenant model (7.2, 7.3)

```mermaid
erDiagram
  organizations ||--o{ memberships : has
  users ||--o{ memberships : joins
  organizations ||--o{ websites : owns
  organizations ||--o{ documents : owns
  websites ||--o{ conversations : starts
  conversations ||--o{ messages : holds
  conversations ||--o| leads : produces
```

- Every business row carries `org_id`: websites, conversations, messages, leads, LLM calls, documents, chunks, safety events, attachments.
- Code that only knows the parent can't put a row in the wrong organization: triggers copy `org_id` from the website, conversation or document.
- Rows from before Phase 7, the internal test chat and `ADMIN_TOKEN` scripts belong to the **Default** organization (fixed id `00000000-0000-4000-8000-000000000001`).

### Two kinds of database access

| Path | Runs as | How it stays in one organization |
|---|---|---|
| Dashboard (`/api/app`) | role `lm_tenant` with `app.org_id` set, inside one transaction (`withTenant`) | PostgreSQL row-level security: every table has `org_id = current_org_id()`, for reads and writes |
| Widget (`/api/public/:siteKey`), worker, super-admin | the owner role (RLS doesn't apply) | Scoped by site key, by job, or meant to see everything |

The dashboard is where a person picks what to read, so that's where the database itself enforces the boundary: a forgotten `WHERE` returns nothing from another organization. `lm_tenant` may edit its organization's name and business profile, but not its limits, features or active flag (column grants).

Note for scale: an HNSW vector search filtered by `org_id` can return fewer than k hits when one organization's chunks are a small share of a big table. pgvector 0.8 iterative scans fix this (`hnsw.iterative_scan = relaxed_order`); until then the keyword half of hybrid search covers it.

## Per-organization settings (7.5)

`organizations.settings` holds the business profile: about, tone, questions to ask, products with prices, things to avoid, a fallback contact. A website can override tone, questions, products and the assistant's name. The API sends the merged profile with every turn; services/ai adds it to the system prompt **after** the security rules (`chat@v3`). Prices in the product list count as known prices for the invented-price check.

## Limits (7.6)

- `monthly_budget_usd`: once this calendar month's LLM cost reaches it, the chat answers with `code: "budget"` and the fallback contact (the widget shows "taking a break" with it).
- `monthly_conversation_limit`: new conversations stop at the limit; open ones continue.
- Both are set by the super-admin. Null = no limit.

## Roles and features (7.7)

| Role | Can |
|---|---|
| owner | everything, including changing roles; an organization always keeps one |
| admin | websites, documents, business profile, invites (up to admin) |
| member | work with leads (Phase 8) |
| viewer | read only |

Feature flags in `organizations.features`: knowledge, attachments (on by default), abTests, agent, webhooks, crm (off by default, for Phases 8 and 9).

## Pages (7.8, 7.9)

- `/login`, `/invite/<token>`
- `/app`: overview, websites (with the embed line), knowledge base, business profile, team, usage
- `/admin`: every organization with its month's chats and cost, limits, features, and onboarding

# Weekly report (12.6)

Every week of the pilot, send the business one short report: how many leads the chat brought, how good they were, and what the AI cost.

## Make it

On the server (or any machine with `DATABASE_URL` pointing at the production database):

```
cd apps/api
npm run weekly-report -- <their slug> > report.md      # last 7 days
npm run weekly-report -- <their slug> 28 > month.md    # last 28 days
```

On the one-server setup: `docker compose exec api node dist/weekly-report.js <slug>`. The slug is in the super-admin panel.

It prints Markdown: chats, engaged visitors, leads, qualified leads (score 60+), contacted and won (from the statuses their team sets), the five best leads, AI cost and cost per qualified lead, the slowest 5% of reply times, answers reused from the FAQ cache, lead corrections, and safety events. It only reads that business's data (the same row-level security as their dashboard).

## Send it

Paste it into an email or a doc, and add three lines of your own above it:

1. **What changed this week:** the documents or questions you adjusted, and why.
2. **What to look at:** for example "three leads asked about weekend delivery: worth adding to the FAQ".
3. **Next week:** what you'll try.

Keep the numbers the same every week, so the business can compare. Mark anything below the scope's targets, and say what you'll do about it.

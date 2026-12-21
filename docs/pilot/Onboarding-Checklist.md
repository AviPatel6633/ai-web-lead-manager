# Onboarding checklist (12.3)

About an hour, ideally with the business owner on a call. Each step names where it is done.

## Before the session (super-admin)

- [ ] Admin panel > New organization: their name and the owner's email. Copy the invite link and send it to them.
- [ ] Set the monthly AI budget and conversation limit agreed in the scope.
- [ ] Turn on the features in scope: knowledge base (on by default), attachments, FAQ answer cache, webhooks, CRM sync, the team assistant.

## With them (owner, in their dashboard)

- [ ] They accept the invite and set a password (at least 10 characters).
- [ ] **Settings > Business profile:** what they do, tone, the questions from the discovery call, products with prices (only these prices can be quoted), things never to say, fallback contact.
- [ ] **Settings > Privacy:** retention days if not 365.
- [ ] **Knowledge:** upload the price list, FAQ and policies (PDF, Word as PDF, Markdown, text or HTML). Wait until each shows "ready".
- [ ] **Websites > Add:** the site's name and its address(es) as allowed origins. Copy the snippet.
- [ ] **Test it before it goes live:** open the website's test page (or the snippet on a staging page) and ask the 10 real questions from the discovery call. For each wrong or weak answer: fix the document or the profile, not the reply.
- [ ] **Team:** invite the people who will follow up (member) and those who only look (viewer).
- [ ] **Integrations** (if in scope): connect HubSpot, or add their webhook URL ([Website-and-CRM-Integration.md](Website-and-CRM-Integration.md)).
- [ ] Publish their privacy notice and put its link in the website's settings.

## Go live

- [ ] Add the snippet to the website (next document).
- [ ] Send one test chat from a phone, give a test email, and check the lead appears in the dashboard (it is extracted when the chat goes quiet for 10 minutes).
- [ ] Tell them where to look each morning: Leads, sorted by score.

## Tailoring in week 1 and 2

- Read 20 real chats in the conversation viewer together.
- Missing question? Add it to "questions to ask". Wrong fact? Fix the document. Wrong lead field? Click "Wrong" on the lead and correct it: corrections become extraction test cases (`npm run export-feedback`).
- If two ways of asking for contact details are worth comparing, run an A/B test (Experiments page) once there are at least 100 chats a variant.

# Phase 12: the pilot business

Phase 12 is one real business using the product. The steps with that business are yours: these files prepare them, so each one starts from a checklist instead of a blank page.

| Step | Whose | Start from |
|---|---|---|
| 12.1 Discovery call | yours | [Discovery-Call-Guide.md](Discovery-Call-Guide.md) |
| 12.2 Scoping doc with success metrics | yours | [Scoping-Template.md](Scoping-Template.md) |
| 12.3 Onboard them; tailor the prompt and documents | yours, with the dashboard | [Onboarding-Checklist.md](Onboarding-Checklist.md) |
| 12.4 Integrate with their website and CRM | built; you do it with them | [Website-and-CRM-Integration.md](Website-and-CRM-Integration.md) |
| 12.5 Debug an issue in their code | yours, when it happens | [../Runbook.md](../Runbook.md) for this product's side |
| 12.6 Weekly report on lead quality and AI cost | built: `npm run weekly-report` | [Weekly-Report.md](Weekly-Report.md) |
| 12.7 Case study and a 10-minute demo | yours, after 4 weeks | [Case-Study-Template.md](Case-Study-Template.md) |

Before the first real visitor: a Claude Console spend limit, `deploy/.env` (or Terraform) filled in, the privacy notice published (`docs/templates/Privacy-Policy-Template.md`), and the red-team evals run once with the real key (`python -m evals.run_injection`).

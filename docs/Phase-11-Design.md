# Phase 11 design: production architecture

- **Step:** 11.0 · **Date:** 21 Dec 2026 · written on `build/complete-product`
- **Goal:** safe and reliable enough for a paying business: deployed from a merge, monitored, backed up, red-teamed, with a delete path and a runbook.

## Two ways to run it

| | A. One server (Docker Compose) | B. AWS, managed services (Terraform) |
|---|---|---|
| For | the first pilot businesses | when uptime and growth matter |
| Where | one VM (EC2, Lightsail or any VPS), 2 vCPU, 4 GB | ECS Fargate + RDS + ElastiCache + ALB in `ap-south-1` (Mumbai) |
| Files | `deploy/docker-compose.yml`, `deploy/.env` | `infra/terraform/` |
| HTTPS | Caddy, automatic certificates | ACM certificate on the load balancer |
| Database | PostgreSQL container + nightly `pg_dump` (11.6) | RDS PostgreSQL with automated backups and point-in-time restore |
| Secrets | `deploy/.env` on the server (mode 600) | AWS Secrets Manager, injected into the containers |
| Rough monthly cost (check the AWS pricing calculator) | $15 to $40 | $120 to $200 before LLM costs |
| Deploy | `scripts/deploy-compose.sh` over SSH, or by hand | GitHub Actions on merge to `main` (11.2) |

Both run the same four images: `ai` (services/ai), `api` and `worker` (apps/api, two commands), and `web` (the built pages). Nothing in the code depends on which shape runs it.

## B in a picture

```mermaid
flowchart LR
  V[Visitor's browser, widget] --> CF[ALB :443, ACM certificate]
  D[Dashboard users] --> CF
  CF -- "/api/*" --> API[ECS service: api x2]
  CF -- "everything else" --> WEB[ECS service: web x1, static pages]
  API --> AI[ECS service: ai x2, private DNS ai.lead.local]
  WK[ECS service: worker x1] --> AI
  API --> RDS[(RDS PostgreSQL + pgvector, private subnets)]
  WK --> RDS
  API --> R[(ElastiCache Redis, private subnets)]
  WK --> R
  API --- EFS[(EFS: uploaded files)]
  WK --- EFS
  AI --> LLM[LLM and embedding providers]
  SM[Secrets Manager] -. at start .-> API & WK & AI
  API & WK & AI & WEB --> CW[CloudWatch logs, metrics, alarms -> SNS email]
```

## Decisions

| # | Decision | Choice | Why |
|---|---|---|---|
| H1 | Region | `ap-south-1` (Mumbai) | The first businesses and their visitors are in India; keeps visitor data in India, which makes DPDP Act questions simpler |
| H2 | Containers | ECS Fargate, not Kubernetes | Four small services; Fargate has no servers or cluster to patch |
| H3 | Network | Tasks in public subnets with public IPs, inbound only from the ALB's security group; database and Redis in private subnets | Avoids a NAT gateway (about $35 a month) while keeping every port closed to the internet. Move tasks to private subnets with a NAT when the budget allows |
| H4 | Uploaded files | EFS mounted at `/data/uploads` | No code change from the one-server setup. Object storage (S3) is the next step if uploads grow |
| H5 | Service-to-service | ECS Service Connect: `api` and `worker` reach `ai` at `http://ai:8000`; `ai` reaches `api` at `http://api:4000` | Same names as Compose, so the same environment values work in both shapes |
| H6 | Secrets | Secrets Manager entries per value, referenced by the task definitions | No secret in Terraform state as plain text beyond the generated database password, no secret in images or GitHub |
| H7 | Deploy identity | GitHub OIDC role, no long-lived AWS keys in GitHub | A leaked repository secret can't deploy |
| H8 | Migrations | A one-off `api` task runs `node dist/migrate.js` before services update | Migrations are forward-only and safe to repeat (2.3); the running version keeps working while they run, because each migration only adds |
| H9 | Releases | Images tagged with the git commit; services updated with ECS rolling deploys and the circuit breaker with rollback on | A bad image that fails health checks rolls back by itself |
| H10 | Web on B | The `web` image with `deploy/Caddyfile.static`: static files only, no TLS (the ALB does HTTPS and routes `/api/*`) | One Dockerfile, two Caddy configs |

## Health and scaling

- Health: `GET /api/health` (api), `GET /health` (ai); the ALB and Compose use them.
- The ALB idle timeout is 120 s so streamed replies are not cut (`AI_SERVICE_TIMEOUT_MS` is 65 s).
- Scale `api` and `ai` on CPU above 60%; `worker` stays at 1 (jobs are claimed with `skip locked`, so 2 are safe when needed).
- Load test numbers: Phase-10-Design.md, 10.4.

## What needs the owner

- An AWS account with a monthly budget alarm, a domain, and the provider keys. Terraform and the deploy workflow are ready but have never been applied: the first `terraform apply` is the owner's, after reading `infra/terraform/README.md`.
- A Claude Console spend limit (step 0.x) before any real key is used.

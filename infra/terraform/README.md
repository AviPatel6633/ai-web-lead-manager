# AWS setup with Terraform (11.3, 11.4)

This folder describes shape B of `docs/Phase-11-Design.md`: ECS Fargate, RDS PostgreSQL with pgvector, ElastiCache Redis, EFS for uploads, an HTTPS load balancer, Secrets Manager, CloudWatch alarms and a monthly budget, in `ap-south-1`.

**It has never been applied.** The build machine could check its formatting (`terraform fmt`) but not download the AWS provider, so `terraform validate` and `plan` are the first real checks. Expect to fix small things on the first `plan`. Applying it creates resources that cost money every hour (roughly $120 to $200 a month before LLM costs).

## What you need

- An AWS account you control, with MFA on the root user, and the AWS CLI signed in as an admin user (`aws sts get-caller-identity` works).
- Terraform 1.9 or newer.
- The domain you'll use (for example `leads.yourdomain.in`), and access to its DNS.
- The provider keys (Claude, and optionally OpenAI and Voyage).

## Steps

1. **State bucket** (once): Terraform keeps what it created in a state file. Keep it in S3, not on your laptop:

   ```
   aws s3api create-bucket --bucket lead-manager-terraform-state-<account id> --region ap-south-1 \
     --create-bucket-configuration LocationConstraint=ap-south-1
   aws s3api put-bucket-versioning --bucket lead-manager-terraform-state-<account id> --versioning-configuration Status=Enabled
   ```

   Then uncomment the `backend "s3"` block in `versions.tf` and put your bucket name in it.

2. **Settings:** `cp terraform.tfvars.example terraform.tfvars` and fill in `domain` and `alert_email` (and `route53_zone_id` if the domain's DNS is in Route 53).

3. **First plan:** `terraform init` then `terraform plan`. Read what it will create.

4. **Certificate first** (only if your DNS is not in Route 53):

   ```
   terraform apply -target=aws_acm_certificate.main
   terraform output certificate_validation_records
   ```

   Add that CNAME record at your DNS provider. The certificate is issued within minutes once the record is visible.

5. **Images:** the services need images to start. Either merge to `main` once GitHub is set up (step 7) and let the workflow push them, or push the first ones by hand:

   ```
   aws ecr get-login-password | docker login --username AWS --password-stdin <registry>
   docker build -t <registry>/lead-ai:latest services/ai && docker push <registry>/lead-ai:latest
   docker build -f apps/api/Dockerfile -t <registry>/lead-api:latest . && docker push <registry>/lead-api:latest
   docker build -f apps/web/Dockerfile --build-arg CADDYFILE=deploy/Caddyfile.static -t <registry>/lead-web:latest . && docker push <registry>/lead-web:latest
   ```

   (`terraform apply -target=aws_ecr_repository.app` creates the repositories first; the registry is in the `github_actions_variables` output.)

6. **Everything else:** `terraform apply`. Then:
   - Put the provider keys into Secrets Manager (they start as `unset`):

     ```
     aws secretsmanager put-secret-value --secret-id lead/LLM_API_KEY --secret-string 'sk-ant-...'
     ```

     Do the same for any other entry in the `secrets_to_fill` output you use, then restart the services: `aws ecs update-service --cluster lead --service lead-ai --force-new-deployment` (and `lead-api`, `lead-worker`).
   - Run the migrations once: `scripts/ecs-migrate.sh lead`.
   - Confirm the alarm subscription email AWS sends to `alert_email`.
   - Without Route 53: point your domain at `load_balancer_dns` with a CNAME record.
   - Create the first super-admin with a one-off task, using a temporary password (it is visible in the task's details to anyone with ECS access, so change it after you sign in, under Settings > Your password):

     ```
     aws ecs run-task --cluster lead --launch-type FARGATE --task-definition lead-api \
       --network-configuration "$(aws ecs describe-services --cluster lead --services lead-api --query 'services[0].networkConfiguration')" \
       --overrides '{"containerOverrides":[{"name":"api","command":["node","dist/create-admin.js","you@example.com","Your Name"],"environment":[{"name":"SUPER_ADMIN_PASSWORD","value":"a-temporary-password"}]}]}'
     ```

7. **GitHub deploys:** in the repository's Settings > Secrets and variables > Actions > Variables, add each value of `terraform output github_actions_variables`. Add the `production` environment with yourself as a required reviewer. From then on every merge to `main` tests, builds and deploys.

## What it creates

| File | What |
|---|---|
| network.tf | VPC, 2 public and 2 private subnets, security groups (only the load balancer is open to the internet) |
| data.tf | RDS PostgreSQL 17 (encrypted, backups for `db_backup_days`, deletion protection), Redis, EFS for uploads with daily backup |
| secrets.tf | Secrets Manager entries; tokens and the database URL are generated |
| ecr.tf | Image repositories (immutable tags, scan on push, keep 30) |
| alb.tf | HTTPS load balancer, certificate, `/api/*` to the API |
| iam.tf | Roles for ECS and for GitHub Actions (OIDC, main branch and the production environment only) |
| ecs.tf | Cluster, the four services, Service Connect names `ai` and `api`, CPU autoscaling |
| monitoring.tf | Alarms (5xx, health, p95, database CPU and storage, app ALERT lines, error lines) to email, and a monthly AWS budget |

## Known limits

- Tasks run in public subnets with public IPs (no NAT gateway, to save about $35 a month); their security group only accepts traffic from the load balancer and each other.
- The database connection uses TLS without checking the certificate authority (`sslmode=no-verify`). To check it, add the RDS CA bundle to the api image and switch to `verify-full`.
- If your account already has a GitHub OIDC provider, import it instead of creating a second one: `terraform import aws_iam_openid_connect_provider.github <its ARN>`.
- Destroying: RDS has deletion protection and takes a final snapshot. Turn protection off in `data.tf` first if you really mean to delete everything.

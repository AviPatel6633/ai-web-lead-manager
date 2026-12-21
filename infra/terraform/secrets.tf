# H6: every secret is a Secrets Manager entry the containers read at start.
# Generated ones are filled by Terraform. Provider keys start as "unset": put the
# real values in with the AWS console or CLI (README.md); Terraform then leaves them alone.

resource "random_password" "token" {
  for_each = toset(["ADMIN_TOKEN", "INTERNAL_TOKEN"])
  length   = 48
  special  = false
}

resource "random_id" "integrations_key" {
  byte_length = 32 # INTEGRATIONS_KEY: 64 hex characters
}

locals {
  generated_secrets = {
    ADMIN_TOKEN      = random_password.token["ADMIN_TOKEN"].result
    INTERNAL_TOKEN   = random_password.token["INTERNAL_TOKEN"].result
    INTEGRATIONS_KEY = random_id.integrations_key.hex
    DATABASE_URL     = "postgres://leadmanager:${random_password.db.result}@${aws_db_instance.main.address}:5432/leadmanager?sslmode=no-verify"
  }
  owner_secrets = ["LLM_API_KEY", "OPENAI_API_KEY", "VOYAGE_API_KEY", "RESEND_API_KEY", "HUBSPOT_CLIENT_SECRET"]
}

resource "aws_secretsmanager_secret" "generated" {
  for_each                = local.generated_secrets
  name                    = "lead/${each.key}"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "generated" {
  for_each      = local.generated_secrets
  secret_id     = aws_secretsmanager_secret.generated[each.key].id
  secret_string = each.value
}

resource "aws_secretsmanager_secret" "owner" {
  for_each                = toset(local.owner_secrets)
  name                    = "lead/${each.key}"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "owner" {
  for_each      = toset(local.owner_secrets)
  secret_id     = aws_secretsmanager_secret.owner[each.key].id
  secret_string = "unset"
  lifecycle {
    ignore_changes = [secret_string]
  }
}

locals {
  secret_arns = merge(
    { for k, s in aws_secretsmanager_secret.generated : k => s.arn },
    { for k, s in aws_secretsmanager_secret.owner : k => s.arn },
  )
}

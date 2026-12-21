output "app_url" {
  value = "https://${var.domain}"
}

output "load_balancer_dns" {
  description = "Without Route 53: point your domain at this with a CNAME (or ALIAS) record"
  value       = aws_lb.main.dns_name
}

output "certificate_validation_records" {
  description = "Without Route 53: add these CNAME records so the HTTPS certificate is issued"
  value       = [for o in aws_acm_certificate.main.domain_validation_options : { name = o.resource_record_name, type = o.resource_record_type, value = o.resource_record_value }]
}

# For the GitHub repository's Actions variables (11.2).
output "github_actions_variables" {
  value = {
    AWS_DEPLOY_ROLE_ARN = aws_iam_role.deploy.arn
    AWS_REGION          = var.region
    ECR_REGISTRY        = local.registry
    ECS_CLUSTER         = aws_ecs_cluster.main.name
    APP_DOMAIN          = var.domain
  }
}

output "secrets_to_fill" {
  description = "Put the real values in these Secrets Manager entries (README.md)"
  value       = [for k in local.owner_secrets : "lead/${k}"]
}

output "database_endpoint" {
  value = aws_db_instance.main.address
}

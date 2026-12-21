variable "region" {
  description = "AWS region (H1: Mumbai keeps visitor data in India)"
  type        = string
  default     = "ap-south-1"
}

variable "environment" {
  type    = string
  default = "production"
}

variable "domain" {
  description = "The dashboard and widget domain, e.g. leads.example.com"
  type        = string
}

variable "route53_zone_id" {
  description = "Route 53 hosted zone for the domain; empty = add the DNS records by hand (outputs show them)"
  type        = string
  default     = ""
}

variable "github_repository" {
  description = "owner/name of the repository allowed to deploy (GitHub OIDC)"
  type        = string
  default     = "AviPatel6633/ai-web-lead-manager"
}

variable "image_tag" {
  description = "Image tag for the first apply; later deploys come from GitHub Actions"
  type        = string
  default     = "latest"
}

variable "alert_email" {
  description = "Where alarms are emailed (confirm the subscription email AWS sends)"
  type        = string
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.small"
}

variable "db_backup_days" {
  description = "Days of automated RDS backups and point-in-time restore (11.6)"
  type        = number
  default     = 14
}

variable "desired_count" {
  description = "Tasks per service at the start"
  type        = map(number)
  default     = { ai = 2, api = 2, worker = 1, web = 1 }
}

variable "app_settings" {
  description = "Non-secret settings passed to api, worker and ai (names as in the .env files)"
  type        = map(string)
  default = {
    LLM_PROVIDERS             = "anthropic"
    EMBEDDING_PROVIDER        = "fake"
    RERANK_PROVIDER           = "lexical"
    KNOWLEDGE_MODE            = "always"
    MODERATION                = "heuristic"
    PROMPT_CACHE              = "true"
    EMAIL_PROVIDER            = "log"
    CONVERSATION_IDLE_MINUTES = "10"
    DAILY_SPEND_ALERT_USD     = "5"
    DATA_RETENTION_DAYS       = "365"
  }
}

variable "monthly_budget_usd" {
  description = "AWS cost budget; AWS emails alert_email at 80% and 100%"
  type        = number
  default     = 250
}

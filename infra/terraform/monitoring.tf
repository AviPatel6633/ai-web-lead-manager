# 11.5 Monitoring and alerts: every alarm emails var.alert_email through SNS.

resource "aws_sns_topic" "alerts" {
  name = "${local.name}-alerts"
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

locals {
  alb_dim = { LoadBalancer = aws_lb.main.arn_suffix }
  alarms = {
    # Errors: the load balancer or the API answering 5xx.
    "api-5xx" = {
      namespace = "AWS/ApplicationELB", metric = "HTTPCode_Target_5XX_Count", stat = "Sum", period = 300,
      threshold = 10, compare = "GreaterThanThreshold", dims = merge(local.alb_dim, { TargetGroup = aws_lb_target_group.api.arn_suffix }),
      what      = "More than 10 server errors from the API in 5 minutes"
    }
    "alb-5xx" = {
      namespace = "AWS/ApplicationELB", metric = "HTTPCode_ELB_5XX_Count", stat = "Sum", period = 300,
      threshold = 10, compare = "GreaterThanThreshold", dims = local.alb_dim,
      what      = "The load balancer could not reach healthy tasks"
    }
    "api-unhealthy" = {
      namespace = "AWS/ApplicationELB", metric = "HealthyHostCount", stat = "Minimum", period = 60,
      threshold = 1, compare = "LessThanThreshold", dims = merge(local.alb_dim, { TargetGroup = aws_lb_target_group.api.arn_suffix }),
      what      = "No healthy API task"
    }
    # Latency: whole replies, measured at the load balancer (budget 4 s, 10.3).
    "api-latency-p95" = {
      namespace = "AWS/ApplicationELB", metric = "TargetResponseTime", stat = "p95", period = 300,
      threshold = 8, compare = "GreaterThanThreshold", dims = merge(local.alb_dim, { TargetGroup = aws_lb_target_group.api.arn_suffix }),
      what      = "API p95 response time over 8 s for 15 minutes"
    }
    "db-cpu" = {
      namespace = "AWS/RDS", metric = "CPUUtilization", stat = "Average", period = 300,
      threshold = 80, compare = "GreaterThanThreshold", dims = { DBInstanceIdentifier = aws_db_instance.main.identifier },
      what      = "Database CPU over 80%"
    }
    "db-storage" = {
      namespace = "AWS/RDS", metric = "FreeStorageSpace", stat = "Minimum", period = 300,
      threshold = 2147483648, compare = "LessThanThreshold", dims = { DBInstanceIdentifier = aws_db_instance.main.identifier },
      what      = "Database free storage under 2 GB"
    }
    # The app's own alerts (daily AI spend over DAILY_SPEND_ALERT_USD, failed jobs)
    # are log lines starting with ALERT, counted by the metric filter below.
    "app-alert" = {
      namespace = "LeadManager", metric = "AppAlerts", stat = "Sum", period = 300,
      threshold = 0, compare = "GreaterThanThreshold", dims = {},
      what      = "The app logged an ALERT line (daily AI spend, failed jobs): see the api and worker logs"
    }
    "app-errors" = {
      namespace = "LeadManager", metric = "AppErrors", stat = "Sum", period = 300,
      threshold = 20, compare = "GreaterThanThreshold", dims = {},
      what      = "More than 20 database or AI service errors in 5 minutes"
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "app" {
  for_each            = local.alarms
  alarm_name          = "lead-${each.key}"
  alarm_description   = each.value.what
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  statistic           = contains(["p95"], each.value.stat) ? null : each.value.stat
  extended_statistic  = contains(["p95"], each.value.stat) ? each.value.stat : null
  period              = each.value.period
  evaluation_periods  = each.key == "api-latency-p95" ? 3 : 1
  threshold           = each.value.threshold
  comparison_operator = each.value.compare
  dimensions          = each.value.dims
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_log_metric_filter" "alert" {
  for_each       = toset(["api", "worker"])
  name           = "lead-${each.key}-alert-lines"
  log_group_name = aws_cloudwatch_log_group.app[each.key].name
  pattern        = "\"ALERT\""
  metric_transformation {
    name          = "AppAlerts"
    namespace     = "LeadManager"
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_log_metric_filter" "errors" {
  for_each       = toset(["api", "worker"])
  name           = "lead-${each.key}-errors"
  log_group_name = aws_cloudwatch_log_group.app[each.key].name
  pattern        = "?\"Database error\" ?\"AI service unreachable\" ?\"AI service timed out\" ?\"AI service returned\""
  metric_transformation {
    name          = "AppErrors"
    namespace     = "LeadManager"
    value         = "1"
    default_value = "0"
  }
}

# The AWS bill itself: email at 80% of the monthly budget and when it is forecast to pass it.
resource "aws_budgets_budget" "monthly" {
  name         = "lead-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.alert_email]
  }
}

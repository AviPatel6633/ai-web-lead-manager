# The four services on ECS Fargate (H2, H5). GitHub Actions later registers new
# task definition revisions with new images; Terraform ignores those changes.

resource "aws_ecs_cluster" "main" {
  name = local.name
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

resource "aws_service_discovery_http_namespace" "main" {
  name = "lead.local"
}

resource "aws_cloudwatch_log_group" "app" {
  for_each          = toset(["ai", "api", "worker", "web"])
  name              = "/ecs/lead-${each.key}"
  retention_in_days = 30
}

locals {
  registry = split("/", aws_ecr_repository.app["api"].repository_url)[0]
  settings = [for k, v in var.app_settings : { name = k, value = v }]
  api_env = concat(local.settings, [
    { name = "AI_SERVICE_URL", value = "http://ai:8000" },
    { name = "REDIS_URL", value = "redis://${aws_elasticache_cluster.main.cache_nodes[0].address}:6379" },
    { name = "UPLOAD_DIR", value = "/data/uploads" },
    { name = "DEV_CHAT", value = "false" },
    { name = "TRUST_PROXY", value = "true" },
    { name = "APP_URL", value = "https://${var.domain}" },
    { name = "COOKIE_SECURE", value = "true" },
  ])
  api_secrets = [for k in ["DATABASE_URL", "ADMIN_TOKEN", "INTERNAL_TOKEN", "INTEGRATIONS_KEY", "RESEND_API_KEY", "HUBSPOT_CLIENT_SECRET"] :
  { name = k, valueFrom = local.secret_arns[k] }]
  ai_env = concat(local.settings, [{ name = "API_INTERNAL_URL", value = "http://api:4000" }])
  ai_secrets = [for k in ["LLM_API_KEY", "OPENAI_API_KEY", "VOYAGE_API_KEY", "INTERNAL_TOKEN"] :
  { name = k, valueFrom = local.secret_arns[k] }]

  services = {
    ai = {
      cpu = 512, memory = 1024, port = 8000, image = "ai"
      env = local.ai_env, secrets = local.ai_secrets, command = null, uploads = false
    }
    api = {
      cpu = 512, memory = 1024, port = 4000, image = "api"
      env = local.api_env, secrets = local.api_secrets, command = null, uploads = true
    }
    worker = {
      cpu = 256, memory = 512, port = null, image = "api"
      env = local.api_env, secrets = local.api_secrets, command = ["node", "dist/worker-main.js"], uploads = true
    }
    web = {
      cpu = 256, memory = 512, port = 80, image = "web"
      env = [], secrets = [], command = null, uploads = false
    }
  }
}

resource "aws_ecs_task_definition" "app" {
  for_each                 = local.services
  family                   = "lead-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = each.value.cpu
  memory                   = each.value.memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([merge(
    {
      name                   = each.key
      image                  = "${local.registry}/lead-${each.value.image}:${var.image_tag}"
      essential              = true
      environment            = each.value.env
      secrets                = each.value.secrets
      linuxParameters        = { initProcessEnabled = true }
      readonlyRootFilesystem = false
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.app[each.key].name
          awslogs-region        = var.region
          awslogs-stream-prefix = each.key
        }
      }
      mountPoints = each.value.uploads ? [{ sourceVolume = "uploads", containerPath = "/data/uploads" }] : []
    },
    each.value.port == null ? {} : {
      portMappings = [{ name = each.key, containerPort = each.value.port, protocol = "tcp", appProtocol = "http" }]
    },
    # The api image runs migrations before the server; on ECS they run as a
    # one-off task instead (H8), so the service starts the server directly.
    each.key == "api" ? { command = ["node", "dist/server.js"] } : {},
    each.value.command == null ? {} : { command = each.value.command },
  )])

  dynamic "volume" {
    for_each = each.value.uploads ? [1] : []
    content {
      name = "uploads"
      efs_volume_configuration {
        file_system_id     = aws_efs_file_system.uploads.id
        transit_encryption = "ENABLED"
        authorization_config {
          access_point_id = aws_efs_access_point.uploads.id
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [container_definitions] # images are updated by deploys (11.2)
  }
}

resource "aws_ecs_service" "app" {
  for_each               = local.services
  name                   = "lead-${each.key}"
  cluster                = aws_ecs_cluster.main.id
  task_definition        = aws_ecs_task_definition.app[each.key].arn
  desired_count          = var.desired_count[each.key]
  launch_type            = "FARGATE"
  enable_execute_command = false
  propagate_tags         = "SERVICE"

  network_configuration {
    subnets          = aws_subnet.public[*].id
    security_groups  = [aws_security_group.tasks.id]
    assign_public_ip = true # H3: no NAT gateway
  }

  # H9: a release that fails its health checks rolls back by itself.
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200

  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.main.arn
    dynamic "service" {
      for_each = contains(["ai", "api"], each.key) ? [1] : []
      content {
        port_name = each.key
        client_alias {
          port     = each.value.port
          dns_name = each.key
        }
      }
    }
  }

  dynamic "load_balancer" {
    for_each = contains(["api", "web"], each.key) ? [1] : []
    content {
      target_group_arn = each.key == "api" ? aws_lb_target_group.api.arn : aws_lb_target_group.web.arn
      container_name   = each.key
      container_port   = each.value.port
    }
  }

  lifecycle {
    ignore_changes = [task_definition, desired_count] # deploys and autoscaling own these
  }
  depends_on = [aws_lb_listener.https]
}

# Scale api and ai on CPU (Phase-11-Design.md, "Health and scaling").
resource "aws_appautoscaling_target" "app" {
  for_each           = toset(["ai", "api"])
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.main.name}/${aws_ecs_service.app[each.key].name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = var.desired_count[each.key]
  max_capacity       = 6
}

resource "aws_appautoscaling_policy" "cpu" {
  for_each           = aws_appautoscaling_target.app
  name               = "${each.key}-cpu-60"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = each.value.service_namespace
  resource_id        = each.value.resource_id
  scalable_dimension = each.value.scalable_dimension
  target_tracking_scaling_policy_configuration {
    target_value = 60
    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
    scale_in_cooldown  = 300
    scale_out_cooldown = 60
  }
}

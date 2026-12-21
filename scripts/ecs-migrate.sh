#!/usr/bin/env bash
# 11.2: run pending database migrations as a one-off task of the newest api task
# definition, in the api service's network, and fail the deploy if they fail.
# Usage: ecs-migrate.sh CLUSTER
set -euo pipefail
CLUSTER="$1"

network="$(aws ecs describe-services --cluster "$CLUSTER" --services lead-api \
  --query 'services[0].networkConfiguration' --output json)"
task="$(aws ecs run-task --cluster "$CLUSTER" --launch-type FARGATE --task-definition lead-api \
  --network-configuration "$network" \
  --overrides '{"containerOverrides":[{"name":"api","command":["node","dist/migrate.js"]}]}' \
  --query 'tasks[0].taskArn' --output text)"
echo "Migration task: $task"
aws ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$task"
code="$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$task" \
  --query 'tasks[0].containers[?name==`api`].exitCode | [0]' --output text)"
if [ "$code" != "0" ]; then
  echo "Migrations failed (exit code $code). See the task's logs in CloudWatch: /ecs/lead-api" >&2
  exit 1
fi
echo "Migrations done."

#!/usr/bin/env bash
# 11.2: register a new revision of each service's task definition, pointing at
# the images of one release. Usage: ecs-new-revision.sh CLUSTER REGISTRY TAG SERVICE...
# The worker runs the api image with another command, so it gets lead-api.
set -euo pipefail
CLUSTER="$1"; REGISTRY="$2"; TAG="$3"; shift 3
: "$CLUSTER"

for service in "$@"; do
  image_repo="lead-$service"
  [ "$service" = "worker" ] && image_repo="lead-api"
  current="$(aws ecs describe-task-definition --task-definition "lead-$service" --query taskDefinition --output json)"
  next="$(jq --arg image "$REGISTRY/$image_repo:$TAG" --arg name "$service" '
    .containerDefinitions |= map(if .name == $name then .image = $image else . end)
    | del(.taskDefinitionArn, .revision, .status, .requiresAttributes, .compatibilities,
          .registeredAt, .registeredBy, .deregisteredAt)' <<<"$current")"
  arn="$(aws ecs register-task-definition --cli-input-json "$next" --query taskDefinition.taskDefinitionArn --output text)"
  echo "lead-$service -> $arn"
done

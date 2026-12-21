#!/usr/bin/env bash
# Deploy a commit on the one-server setup (11.1). Run it ON the server, from the
# repository folder:   scripts/deploy-compose.sh [git-ref]   (default: origin/main)
#
# 1. fetches and checks out the ref, 2. builds the images tagged with the commit,
# 3. restarts what changed (the api container runs pending migrations first),
# 4. waits until api reports healthy, or stops with the logs to read.
set -euo pipefail

REF="${1:-origin/main}"
cd "$(dirname "$0")/.."
[ -f deploy/.env ] || { echo "deploy/.env is missing: copy deploy/.env.example and fill it in" >&2; exit 1; }

git fetch --quiet origin
git checkout --quiet --detach "$REF"
export RELEASE
RELEASE="$(git rev-parse --short HEAD)"
echo "Deploying $RELEASE ($REF)"

cd deploy
docker compose build --pull
docker compose up -d --remove-orphans

for _ in $(seq 1 30); do
  status="$(docker inspect --format '{{.State.Health.Status}}' "$(docker compose ps -q api)" 2>/dev/null || echo starting)"
  if [ "$status" = "healthy" ]; then
    echo "Release $RELEASE is up."
    docker image prune -f --filter "until=168h" >/dev/null
    exit 0
  fi
  sleep 5
done
echo "api did not become healthy within 150 s. Last logs:" >&2
docker compose logs --tail 50 api >&2
echo "To go back: scripts/deploy-compose.sh <previous commit>" >&2
exit 1

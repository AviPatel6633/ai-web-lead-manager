# The web front door: the built pages served by Caddy. Build from the repo root:
#   docker build -f apps/web/Dockerfile -t lead-web .
# One server (deploy/Caddyfile, the default): Caddy also proxies /api and gets
# HTTPS certificates. AWS (11.3): --build-arg CADDYFILE=deploy/Caddyfile.static,
# because the load balancer does HTTPS and sends /api to the API itself.
FROM node:24-slim AS build
WORKDIR /app/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web ./
RUN npm run build

FROM caddy:2
ARG CADDYFILE=deploy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
COPY ${CADDYFILE} /etc/caddy/Caddyfile

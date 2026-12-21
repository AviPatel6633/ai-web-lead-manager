# The web front door: the built pages served by Caddy, which also proxies /api
# to the API and gets HTTPS certificates. Build from the repo root:
#   docker build -f apps/web/Dockerfile -t lead-web .
FROM node:24-slim AS build
WORKDIR /app/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web ./
RUN npm run build

FROM caddy:2
COPY --from=build /app/apps/web/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile

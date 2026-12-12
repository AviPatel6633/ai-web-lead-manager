# The API image, with the built web app (widget.js, /admin, /demo) inside.
# Build from the repo root:  docker build -f apps/api/Dockerfile -t lead-api .

# 1. Build the web app.
FROM node:24-slim AS web
WORKDIR /app/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web ./
RUN npm run build

# 2. Build the API.
FROM node:24-slim AS api
WORKDIR /app/apps/api
COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci
COPY apps/api ./
RUN npm run build && npm prune --omit=dev

# 3. The image that runs: compiled API, migrations, production packages, web files.
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app/apps/api
COPY --from=api /app/apps/api/package.json ./
COPY --from=api /app/apps/api/node_modules ./node_modules
COPY --from=api /app/apps/api/dist ./dist
COPY --from=api /app/apps/api/migrations ./migrations
COPY --from=web /app/apps/web/dist /app/apps/web/dist
ENV STATIC_DIR=../web/dist
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:4000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
# Run pending migrations, then start. Both are safe to repeat.
CMD ["sh", "-c", "node dist/migrate.js && node dist/server.js"]

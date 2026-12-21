# The API image (also runs the worker with a different command).
# Build from the repo root:  docker build -f apps/api/Dockerfile -t lead-api .
FROM node:24-slim AS build
WORKDIR /app/apps/api
COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci
COPY apps/api ./
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app/apps/api
COPY --from=build /app/apps/api/package.json ./
COPY --from=build /app/apps/api/node_modules ./node_modules
COPY --from=build /app/apps/api/dist ./dist
COPY --from=build /app/apps/api/migrations ./migrations
RUN mkdir -p /data/uploads && chown node /data/uploads
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:4000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
# Pending migrations first (safe to repeat), then the API. The worker service
# overrides this with: node dist/worker-main.js
CMD ["sh", "-c", "node dist/migrate.js && node dist/server.js"]

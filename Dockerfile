# AiHubs API and batch (NestJS). One image, two containers: `api` runs the default command, `batch` overrides it.
# The `tools` target runs one-off scripts (create-admin, create-search-indexes). See docs/DEPLOY.md.

# Same Node as the tests (22 LTS); Debian slim, so sharp's prebuilt Linux binary fits (glibc).
FROM node:22-bookworm-slim AS base
WORKDIR /app

# 1) All dependencies: cached until package.json or package-lock.json change.
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

# 2) Build both apps (webpack bundles into dist/apps/<app>/main.js).
FROM deps AS build
COPY . .
RUN npx nest build agentshub-api && npx nest build agentshub-batch

# 3) One-off scripts: they run with ts-node from the sources, so this target keeps the dev dependencies.
#    docker compose run --rm tools npm run create-admin
FROM build AS tools
ENV NODE_ENV=production
USER node

# 4) Runtime: production dependencies and the bundles only; runs as the unprivileged `node` user.
FROM base AS runtime
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# uploads/ is a volume (deploy/docker-compose.prod.yml); the directory must exist and belong to `node`
RUN mkdir -p uploads && chown node:node uploads
USER node
EXPOSE 3005
CMD ["node", "dist/apps/agentshub-api/main"]

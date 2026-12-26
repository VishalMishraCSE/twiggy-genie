# Production Dockerfile for @twiggy/server (Node 22, multi-stage)
FROM node:22-slim AS base
RUN corepack enable && npm install -g pnpm@10.34.10
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json ./packages/core/
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/
COPY evals/package.json ./evals/
RUN pnpm install --frozen-lockfile --filter @twiggy/core... --filter @twiggy/server...

FROM deps AS build
COPY packages/core ./packages/core
COPY apps/server ./apps/server
COPY twiggy_genie_v1 ./twiggy_genie_v1
RUN pnpm --filter @twiggy/core build && pnpm --filter @twiggy/server build

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN groupadd -r twiggy && useradd -r -g twiggy twiggy
COPY --from=build --chown=twiggy:twiggy /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=build --chown=twiggy:twiggy /app/node_modules ./node_modules
COPY --from=build --chown=twiggy:twiggy /app/packages/core ./packages/core
COPY --from=build --chown=twiggy:twiggy /app/apps/server ./apps/server
COPY --from=build --chown=twiggy:twiggy /app/twiggy_genie_v1 ./twiggy_genie_v1
USER twiggy
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "apps/server/dist/index.js"]

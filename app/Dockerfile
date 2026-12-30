# syntax=docker/dockerfile:1
# Pin the major (Node 22 LTS, matching .nvmrc/engines); override with a digest
# for fully reproducible deploys: --build-arg NODE_IMAGE=node:22-alpine@sha256:…
ARG NODE_IMAGE=node:22-alpine
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY scripts/ensure-prisma.mjs ./scripts/
RUN npm ci --no-audit --no-fund
COPY . .
RUN node scripts/ensure-prisma.mjs && npx next build \
 && npm prune --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
# pg_dump/pg_restore must match the Postgres 17 server; sqlite3 for ops.
RUN apk add --no-cache postgresql17-client sqlite \
 && mkdir -p /data /backups && chown node:node /data /backups
# Only what production runs: no QA scripts, no demo seed, no dev deps
# (playwright/vitest/typescript pruned). prisma+tsx stay: migrate/bootstrap.
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/src ./src
COPY --from=build --chown=node:node /app/prisma/schema.prisma /app/prisma/schema.postgres.prisma ./prisma/
COPY --from=build --chown=node:node /app/prisma/migrations ./prisma/migrations
COPY --from=build --chown=node:node /app/prisma/migrations-postgres ./prisma/migrations-postgres
COPY --from=build --chown=node:node /app/package.json /app/next.config.ts /app/prisma.config.ts /app/prisma.config.postgres.ts ./
COPY --from=build --chown=node:node /app/scripts/backup.mjs /app/scripts/backup-lib.mjs /app/scripts/restore.mjs /app/scripts/env-check.mjs /app/scripts/start-prod.mjs /app/scripts/ensure-prisma.mjs /app/scripts/bootstrap-owner.ts ./scripts/
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "scripts/start-prod.mjs"]

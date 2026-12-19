# syntax=docker/dockerfile:1.7

FROM node:20-bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

FROM base AS deps
WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --prefer-offline --no-audit --no-fund

FROM base AS builder
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN npx prisma generate
# A build keeps the same deployment ID when promoted or rolled back.
RUN --mount=type=secret,id=build_env \
    export $(cat /run/secrets/build_env) && \
    NEXT_DEPLOYMENT_ID="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')" npm run build

FROM node:20-bookworm AS runner
WORKDIR /app

# node:20-bookworm includes openssl (needed by Prisma to detect libssl version)

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# Standalone output — only copy what's needed
COPY --from=builder /app/public ./public
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
# Prisma CLI + engine for migrate deploy
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder /app/node_modules/prisma ./node_modules/prisma
COPY --from=builder /app/node_modules/bcryptjs ./node_modules/bcryptjs
# BullMQ + ioredis for import job queue (disabled — Redis not configured)
# COPY --from=builder /app/node_modules/bullmq ./node_modules/bullmq
# COPY --from=builder /app/node_modules/ioredis ./node_modules/ioredis

# مجلد مرفقات الصيدلية (يُربط بـ volume في docker-compose) مملوك لمستخدم التشغيل
RUN mkdir -p /app/storage/pharmacy-prescriptions

# Fix permissions for node user
RUN chown -R node:node /app

# Run as non-root user for better container security.
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["sh", "-c", "if [ \"${RUN_DB_MIGRATIONS_ON_BOOT:-false}\" = \"true\" ]; then node node_modules/prisma/build/index.js migrate deploy; fi; node prisma/bootstrap-admin.js; node server.js"]

# syntax=docker/dockerfile:1
# Multi-stage Air-Gapped Production Image for ProcSense (Process Intelligence Workbench)
# Zero outbound network calls required at runtime.

FROM node:20-alpine AS builder
WORKDIR /app

# Install dependencies (supports both npm lockfile and fresh install)
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install --no-audit --no-fund; fi

# Copy source and build production frontend + verify strict TypeScript
COPY . .
RUN npm run lint && npm run build

# Prune build-only dev tools while keeping tsx runtime loader for TypeScript server + worker_threads
RUN npm prune --omit=dev && npm install --no-save --no-audit --no-fund tsx@4.19.2

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/app/data \
    MAX_UPLOAD_MB=50 \
    TRAINING_TIMEOUT_MS=60000

# Create non-root runtime user and persistent project storage directory
RUN addgroup -S procsense && adduser -S procsense -G procsense \
    && mkdir -p /app/data \
    && chown -R procsense:procsense /app

# Copy production runtime artifacts only (exclude unit test files)
COPY --from=builder --chown=procsense:procsense /app/package.json ./
COPY --from=builder --chown=procsense:procsense /app/node_modules ./node_modules
COPY --from=builder --chown=procsense:procsense /app/dist ./dist
COPY --from=builder --chown=procsense:procsense /app/server.ts ./server.ts
COPY --from=builder --chown=procsense:procsense /app/server ./server
COPY --from=builder --chown=procsense:procsense /app/sample_data ./sample_data
RUN rm -f /app/server/*.test.ts

USER procsense
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--import", "tsx", "server.ts"]

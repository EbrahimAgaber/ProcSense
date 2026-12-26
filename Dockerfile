# syntax=docker/dockerfile:1
# Multi-stage Air-Gapped Production Image for ProcSense (Process Intelligence Workbench)
# Zero outbound network calls required at runtime.

FROM node:22-alpine AS builder
WORKDIR /app

# Install dependencies (skip Electron postinstall binary download in Docker)
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --ignore-scripts; else npm install --ignore-scripts --no-audit --no-fund; fi

# Copy source and build production frontend + bundled Node.js server/worker + strict TypeScript check
COPY . .
RUN npm run lint && npm run build && npm run build:server

# Prune devDependencies with zero outbound network calls
RUN npm prune --omit=dev

FROM node:22-alpine AS runner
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

# Copy production runtime artifacts only
COPY --from=builder --chown=procsense:procsense /app/package.json ./
COPY --from=builder --chown=procsense:procsense /app/node_modules ./node_modules
COPY --from=builder --chown=procsense:procsense /app/dist ./dist
COPY --from=builder --chown=procsense:procsense /app/dist-server ./dist-server
COPY --from=builder --chown=procsense:procsense /app/sample_data ./sample_data

USER procsense
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist-server/server.mjs"]

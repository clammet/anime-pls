ARG NODE_IMAGE=node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
FROM ${NODE_IMAGE} AS base
WORKDIR /app
COPY package.json package-lock.json ./

FROM base AS build
RUN npm ci
COPY tsconfig.json vite.config.ts ./
COPY public/ public/
COPY src/ src/
COPY server/ server/
COPY tests/ tests/
RUN npm test && npm run build

FROM base AS runtime
ENV NODE_ENV=production PORT=3000 CACHE_DIR=.cache
RUN npm ci --omit=dev && npm cache clean --force \
    && install -d -o node -g node -m 0750 .cache
COPY server/ server/
COPY src/ src/
COPY --from=build /app/dist/ dist/
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/api/feed').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "server/index.ts", "--production"]

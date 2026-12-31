# Multi-stage: build with dev dependencies, ship without them.
# The runtime image carries only dist/, migrations/ and production deps.

# ── deps ──────────────────────────────────────────────────────────────────────
FROM node:22-alpine AS deps
WORKDIR /app
# Copy only the manifests first so this layer is cached until dependencies
# actually change — editing source does not trigger a reinstall.
COPY package.json package-lock.json ./
# onnxruntime-node's install would fetch CUDA libraries; the finder runs on
# the processor.
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
RUN npm ci

# ── build ─────────────────────────────────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ── runtime ───────────────────────────────────────────────────────────────────
# Debian rather than Alpine: onnxruntime-node, which runs the editor's mask
# finders, is built against glibc and does not load on musl, gcompat or not
# ("fcntl64: symbol not found"). The build stages stay on Alpine; this stage
# installs its own production dependencies.
FROM node:22-trixie-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

# ffprobe extracts duration/dimensions/tags; ffmpeg generates lightweight
# poster frames for film tiles. Media bytes still move directly between B2
# and the client during normal viewing.
# fonts-inter is the face the shared year picture is written in (src/year-wrap).
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates fonts-inter \
  && rm -rf /var/lib/apt/lists/*

# The release this image was built from, for GET /version. Runtime env
# rather than an inlined constant: the API serves the value, it does not
# ship a bundle.
ARG APP_VERSION
ENV APP_VERSION=$APP_VERSION
ARG APP_COMMIT
ENV APP_COMMIT=$APP_COMMIT

COPY package.json package-lock.json ./
# The finder's runtime ships every platform's binaries; this image needs Linux x64's.
RUN ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci --omit=dev \
  && npm cache clean --force \
  && find node_modules/onnxruntime-node/bin -mindepth 2 -maxdepth 2 ! -name linux -exec rm -rf {} + \
  && find node_modules/onnxruntime-node/bin -mindepth 3 -maxdepth 3 ! -name x64 -exec rm -rf {} +

COPY --from=build /app/dist ./dist
# The migration runner resolves `process.cwd()/migrations`, and WORKDIR is
# /app — so these must land at /app/migrations.
COPY migrations ./migrations
# Operational one-offs — the thumbnail backfill, the bucket audits. They need
# the container's storage credentials and database URL to run at all, so
# leaving them out of the image meant copying a file in before every use.
COPY scripts ./scripts

# The rendition volume's mount point, created before the drop to `node` so it
# is owned by the user that has to write to it.
#
# This is load-bearing, not tidiness. Docker seeds an EMPTY named volume from
# the image directory it is mounted over — contents and ownership both — so
# creating this here is what makes the volume node-owned on first mount. A
# root-owned volume and a process running as `node` is EACCES on every
# rendition, reported only as a warning in the media worker.
RUN mkdir -p /srv/media /srv/dlcache && chown node:node /srv/media /srv/dlcache

# Drop root. The node image ships this user; copied files stay world-readable.
USER node

EXPOSE 3000

# Node 22 has global fetch, so the health check needs no extra tooling.
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/main.js"]

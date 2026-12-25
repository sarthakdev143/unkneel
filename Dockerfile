# UNKNEEL: build the client, then run the game server that hosts it.
#
#   docker build -t unkneel .
#   docker run --rm -p 3000:3000 unkneel
#
# Stage 1 builds dist/ with the dev dependencies. Stage 2 carries only what the
# server needs at run time: Node, the `ws` package, server/, shared/ and dist/.

ARG NODE_IMAGE=node:24-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY vite.config.js ./
COPY tools/music.mjs ./tools/music.mjs
COPY tools/brandSlots.mjs ./tools/brandSlots.mjs
COPY tools/worldAssets.mjs ./tools/worldAssets.mjs
COPY tools/bootPreloads.mjs ./tools/bootPreloads.mjs
COPY tools/worldAssetTags.mjs ./tools/worldAssetTags.mjs
COPY shared ./shared
COPY client ./client
# vite.config.js loads server/precompress.js (and, through it, server/static.js)
# to write the .br/.gz siblings at the end of the build.
COPY server ./server
RUN npx vite build

FROM ${NODE_IMAGE}
# UNKNEEL_CONTAINER tells the server its own addresses mean nothing outside:
# the log then points at the published port instead of a bridge address.
# DATA_DIR holds the accounts database and the generated session secret: a volume, so
# progress outlives the container (mount it, e.g. -v ./data:/app/data).
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/app/data \
    UNKNEEL_CONTAINER=1
WORKDIR /app
COPY package.json ./
# `ws` is the server's only runtime dependency and has none of its own; the
# copy is the exact version package-lock.json pinned in the build stage.
COPY --from=build /app/node_modules/ws ./node_modules/ws
COPY shared ./shared
COPY server ./server
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME ["/app/data"]
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
# Node as PID 1 handles SIGTERM itself: `docker stop` closes rooms and sockets cleanly.
CMD ["node", "server/index.js"]

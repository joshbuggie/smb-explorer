# SMB Explorer as a container image. See "Run it in Docker" in the README.
#
# Base image pinned by release and digest, like every other dependency. ffmpeg
# comes from that Alpine release (6.1 in Alpine 3.22, the version the test
# share uses); Alpine deletes a package build once a newer one replaces it, so
# the package is held to its release series, not an exact revision.
ARG NODE_IMAGE=node:26.3.0-alpine3.22@sha256:c7932b9e5e337b0e733d6e16abc1b0e104759e8b05e59ed56586cce967d26dfe

# ---- Build: all dependencies, then the production build ---------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json .npmrc ./
RUN npm ci

COPY . .
# `public` holds files Next serves as they are. The project has none yet, and
# git does not keep an empty folder, so make sure there is one to copy below.
# The build cache is of no use at run time, and neither are the tools that
# made the build.
RUN mkdir -p public \
 && npm run build \
 && rm -rf .next/cache \
 && npm prune --omit=dev

# ---- Run: the build, its run-time dependencies and ffmpeg -------------------
FROM ${NODE_IMAGE}
RUN apk add --no-cache ffmpeg

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

COPY --from=build /app/package.json /app/next.config.ts ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/public ./public
COPY --from=build /app/.next ./.next

# The app's files belong to root and the app runs as `node`, so it cannot
# change its own code. It writes in two places only: `.data` (the session key
# and the previews, which is what a volume is for) and Next's own cache.
RUN mkdir -p .data .next/cache \
 && chown node:node .data .next/cache \
 && chmod 700 .data
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/').then(r => process.exit(r.status < 500 ? 0 : 1), () => process.exit(1))"]

# Next is started directly, not through npm, so that it receives the stop
# signal itself and finishes the requests in flight. The address it listens on
# is the one argument worth changing: `-H 127.0.0.1` when the only way in is
# something that shares the container's network, such as a proxy container.
ENTRYPOINT ["node", "node_modules/next/dist/bin/next", "start"]
CMD ["-H", "0.0.0.0"]

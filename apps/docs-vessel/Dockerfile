# syntax=docker/dockerfile:1
# The docs site on Vessel (docs/plan.html, "The docs site on Vessel, side by side"), as an image:
# the root Dockerfile's, whose comments say why it is laid out so, for this app. The two share
# their base, Node and pnpm, so that they can be compared. Built from the repository's root:
#
#   docker build --file apps/docs-vessel/Dockerfile .
#
# Vessel bundles the pages and the site's own modules into .vessel/build, and leaves the packages
# outside it: the runtime holds that build, the packages, and the two files the server reads.

FROM debian:bookworm-slim AS node
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl libatomic1 xz-utils \
  && rm -rf /var/lib/apt/lists/*
COPY .node-version /tmp/.node-version
RUN set -eux; \
  version="$(tr -d '[:space:]' < /tmp/.node-version)"; \
  case "$(dpkg --print-architecture)" in \
    amd64) arch=x64 ;; \
    arm64) arch=arm64 ;; \
    *) echo "unsupported architecture" >&2; exit 1 ;; \
  esac; \
  tarball="node-v${version}-linux-${arch}.tar.xz"; \
  cd /tmp; \
  curl -fsSLO "https://nodejs.org/dist/v${version}/${tarball}"; \
  curl -fsSL "https://nodejs.org/dist/v${version}/SHASUMS256.txt" | grep " ${tarball}\$" | sha256sum -c -; \
  tar -xJf "${tarball}" -C /usr/local --strip-components=1 --no-same-owner; \
  rm "${tarball}" /tmp/.node-version; \
  node --version; \
  npm i -g pnpm@12.26.0; \
  pnpm --version

# The build: this app, and apps/docs, whose pages it bundles and whose compiler bundle it copies.
FROM node AS build
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/gratos/package.json packages/gratos/
COPY packages/gratos-server/package.json packages/gratos-server/
COPY examples/orders/package.json examples/orders/
COPY apps/docs/package.json apps/docs/
COPY apps/docs-vessel/package.json apps/docs-vessel/
RUN pnpm install --frozen-lockfile --filter "docs..." --filter "docs-vessel..."
COPY tsconfig.base.json tsconfig.json ./
COPY packages/gratos/LICENSE packages/gratos/tsconfig.json packages/gratos/
COPY packages/gratos/src packages/gratos/src
COPY packages/gratos-server/tsconfig.json packages/gratos-server/
COPY packages/gratos-server/src packages/gratos-server/src
COPY apps/docs apps/docs
COPY apps/docs-vessel/tsconfig.json apps/docs-vessel/
COPY apps/docs-vessel/app apps/docs-vessel/app
COPY apps/docs-vessel/lib apps/docs-vessel/lib
COPY apps/docs-vessel/scripts apps/docs-vessel/scripts
RUN pnpm install --frozen-lockfile --offline --filter "docs..." --filter "docs-vessel..."
RUN pnpm --filter docs-vessel run vessel:build
# The deployment a deploy uploaded, when there is one (the glob lets the file be missing).
COPY apps/docs-vessel/package.json apps/docs-vessel/deploy.jso[n] /deploy/

FROM node AS runtime
ENV NODE_ENV=production PORT=3000 VESSEL_STREAM_IDLE_TIMEOUT_MS=60000
WORKDIR /repo
COPY --from=build /repo/package.json /repo/pnpm-workspace.yaml /repo/pnpm-lock.yaml ./
COPY --from=build /repo/packages/gratos-server/package.json packages/gratos-server/
COPY --from=build /repo/apps/docs-vessel/package.json apps/docs-vessel/
RUN pnpm install --frozen-lockfile --prod --filter docs-vessel --filter gratos-server \
  && pnpm store prune \
  && ln -s ../../../apps/docs-vessel/node_modules/effect packages/gratos-server/node_modules/effect
COPY --from=build /repo/packages/gratos-server/src packages/gratos-server/src
COPY --from=build /repo/apps/docs/src/generated/content.json /repo/apps/docs/src/generated/persisted-documents.json apps/docs/src/generated/
# app/docs/server.md/route.ts reads it.
COPY --from=build /repo/apps/docs/content/server.md apps/docs/content/
RUN useradd --system --no-create-home docs
# Its own user's: Vessel keeps the build it runs, and its log of requests, below .vessel/.
COPY --from=build --chown=docs /repo/apps/docs-vessel/.vessel apps/docs-vessel/.vessel
COPY --from=build /deploy/ apps/docs-vessel/
WORKDIR /repo/apps/docs-vessel
USER docs
EXPOSE 3000
CMD ["node", "node_modules/vessel-react/bin/vessel.mjs", "start", "--engine", "node", "--host", "0.0.0.0"]

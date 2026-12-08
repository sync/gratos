# syntax=docker/dockerfile:1
# The docs site's production image (docs/plan.html, "Tests and CI"): apps/docs's host, which
# serves the built React Router app and /graphql from one Node process (apps/docs/src/host.ts).
#
# - The workspace layout is kept: Node type-strips the workspace packages (gratos-server runs from
#   its src/), so there is no pnpm deploy and no --preserve-symlinks.
# - Node's version is read from .node-version (the official linux tarball, checked against its
#   SHASUMS256.txt); pnpm 12.26.0 is installed with npm i -g, as AGENTS.md says.
# - The runtime image installs the docs app's production dependencies only: no test tooling
#   (vitest, Playwright, relay-compiler, Vite, TypeScript).
# - The app listens on $PORT (Railway sets it; 3000 by default), on every interface.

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

# The build: the docs app and the workspace packages it uses, then `react-router build`. The
# manifests come first, so the install is a layer of its own, reused (CI's layer cache) until a
# manifest or the lockfile changes. After the sources, an offline install links what needed them
# (the gratos bin, ./src/cli.ts), from the store the first one filled.
FROM node AS build
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/gratos/package.json packages/gratos/
COPY packages/gratos-server/package.json packages/gratos-server/
COPY examples/orders/package.json examples/orders/
COPY apps/docs/package.json apps/docs/
RUN pnpm install --frozen-lockfile --filter "docs..."
# Only the files the docs build and runtime read (including the tsconfigs Vite/rolldown resolve
# when transforming workspace sources): edits to other packages, tests, or workflows leave these
# layers cached.
COPY tsconfig.base.json tsconfig.json ./
COPY packages/gratos/LICENSE packages/gratos/tsconfig.json packages/gratos/
COPY packages/gratos/src packages/gratos/src
COPY packages/gratos-server/tsconfig.json packages/gratos-server/
COPY packages/gratos-server/src packages/gratos-server/src
COPY apps/docs apps/docs
RUN pnpm install --frozen-lockfile --offline --filter "docs..."
RUN pnpm --filter docs build
# The deployment a deploy uploaded (apps/docs/src/host/deployment.ts): docs-production.yml and
# docs-preview.yml write apps/docs/deploy.json (the commit and the run's deploy id) into the tree
# they upload, never into the repository. /deploy holds it when it is there and nothing otherwise
# (a local or CI build), and the runtime copies what /deploy holds: /healthz then reports the
# commit and the deploy id, or "unknown" for both.
RUN mkdir /deploy \
  && if [ -f apps/docs/deploy.json ]; then cp apps/docs/deploy.json /deploy/; fi

# The runtime: the same layout, with the docs app's production dependencies only, and the build.
# `--filter docs` (not "docs...") keeps the compiler out: gratos is a devDependency, and its
# TypeScript would come with it. gratos-server gets effect and graphql, its peers, from its
# devDependencies in the workspace, which a production install skips: they are linked to the
# docs app's own copies, so the host and the server share one instance of each.
FROM node AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /repo
COPY --from=build /repo/package.json /repo/pnpm-workspace.yaml /repo/pnpm-lock.yaml ./
COPY --from=build /repo/packages/gratos-server/package.json packages/gratos-server/
COPY --from=build /repo/apps/docs/package.json apps/docs/
RUN pnpm install --frozen-lockfile --prod --filter docs \
  && pnpm store prune \
  && mkdir packages/gratos-server/node_modules \
  && ln -s ../../../apps/docs/node_modules/effect packages/gratos-server/node_modules/effect \
  && ln -s ../../../apps/docs/node_modules/graphql packages/gratos-server/node_modules/graphql
COPY --from=build /repo/packages/gratos-server/src packages/gratos-server/src
COPY --from=build /repo/apps/docs/src apps/docs/src
COPY --from=build /repo/apps/docs/build apps/docs/build
COPY --from=build /deploy/ apps/docs/
RUN useradd --system --no-create-home docs
USER docs
EXPOSE 3000
CMD ["node", "apps/docs/src/host.ts"]

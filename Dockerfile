# syntax=docker/dockerfile:1
# GLOBAL ARG: ONE Node image for ALL stages — prod reuses build's node_modules (native addons tied to Node version)
ARG NODE_IMAGE=node:26.15.1-trixie-slim

# --------------> THE BASE IMAGE
# BASE IMAGE LAYER 1: Setup base image based on project & tools we need
FROM ${NODE_IMAGE} AS base

# BASE IMAGE LAYER 2: Install dumb-init package for handling process signals (prod copies the binary from here)
RUN apt-get update && apt-get install -y --no-install-recommends dumb-init && apt-get autoremove -y && apt-get clean -y && rm -rf /var/lib/apt/lists/*

# BASE IMAGE LAYER 3: Create & set dir for subsequent layers so we don't mess with the base image root (/)
WORKDIR /usr/src/app

# BASE IMAGE LAYER 4: Cleanly install ALL dependencies (Otherwise npm run dev doesn't work)
# Bind mounts read package.json & package-lock.json without a COPY layer; this layer only re-runs if they change
# Cache mount speeds up Skaffold's frequent rebuilds without bloating layers
RUN --mount=type=cache,target=/root/.npm \
    --mount=type=bind,source=package.json,target=package.json \
    --mount=type=bind,source=package-lock.json,target=package-lock.json \
    npm ci --ignore-scripts


# --------------> THE DEV IMAGE
# DEV IMAGE LAYER 1: Inherit everything from base (Node + dumb-init + all prod/dev deps already installed)
FROM base AS dev

# DEV IMAGE LAYER 2: Define environment variables
ENV NODE_ENV=development PORT=3000

# DEV IMAGE LAYER 3: Expose ONLY the ports that need to communicate outside the container
EXPOSE ${PORT}

# DEV IMAGE LAYER 4: Needed for Skaffold's initial build even though file sync overlays it afterwards
COPY . .

# DEV IMAGE LAYER 5: Set the default command for starting container with "docker run"
# ENTRYPOINT + CMD split: dumb-init stays PID 1 even if K8s overrides args.
# In K8s manifests, override via "args:" only - "command:" would bypass dumb-init.
# nosemgrep
ENTRYPOINT ["dumb-init", "--"]
# nosemgrep
CMD ["npm", "run", "dev"]


# --------------> THE BUILD IMAGE
# BUILD IMAGE LAYER 1: Inherit everything from base (Node + all prod/dev deps already installed)
FROM base AS build

# BUILD IMAGE LAYER 2: Set before npm ci --omit=dev: some packages branch on it
ENV NODE_ENV=production

# BUILD IMAGE LAYER 3: Copy project files from host (except .dockerignore) as root, fine: this stage is thrown away
COPY . .

# BUILD IMAGE LAYER 4: Run the build script to generate compilation artifacts (ONLY IF WEBPACK BUILD STEP EXIST)
# RUN npm run build

# BUILD IMAGE LAYER 5: Reinstall PROD deps only — npm ci deletes node_modules itself, no rm -rf needed.
# Drop --ignore-scripts if you use native addons that compile on install (bcrypt, better-sqlite3...)
# Cache mount speeds up Skaffold's frequent rebuilds without bloating layers
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts


# --------------> THE PROD IMAGE
# PROD IMAGE LAYER 1: Fresh slim base (same image as base) — no build artifacts, smallest possible attack surface
FROM ${NODE_IMAGE} AS prod

# PROD IMAGE LAYER 2: OCI labels for provenance
LABEL org.opencontainers.image.source="https://github.com/bahaungor/yersen-api" \
      org.opencontainers.image.description="YERSEN NodeJS API server" \
      org.opencontainers.image.licenses="LicenseRef-Proprietary"

# PROD IMAGE LAYER 3: Define environment variables (Set NODE_ENV to production for performance benefits)
ENV NODE_ENV=production PORT=3000

# PROD IMAGE LAYER 4: Copy dumb-init from base image to production image
COPY --from=base /usr/bin/dumb-init /usr/bin/dumb-init

# PROD IMAGE LAYER 5: Create & set dir for subsequent layers so we don't mess with the base image root (/)
WORKDIR /usr/src/app

# PROD IMAGE LAYER 6: TOGGLE - copy app files from build stage. Use ONE option.
# No chown: files stay root-owned, so the app user can read them but never modify them.

# OPTION A (no webpack): whole project folder - already includes prod node_modules
COPY --from=build /usr/src/app/ ./

# OPTION B (webpack): prod node_modules + package.json (needed if "type": "module") + bundled output
# Skip the node_modules line if webpack bundles ALL packages into dist
# COPY --from=build /usr/src/app/node_modules ./node_modules
# COPY --from=build /usr/src/app/package.json ./
# COPY --from=build /usr/src/app/dist/ ./

# PROD IMAGE LAYER 7: Install OS security fixes + remove npm/npx (Fewer scanner findings, fewer tools for attackers)
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

# PROD IMAGE LAYER 8: Run as "node" (non-root user in base img) — numeric UID so K8s "runAsNonRoot: true" can verify 
USER 1000

# PROD IMAGE LAYER 9: Expose ONLY the ports that need to communicate outside the container
EXPOSE ${PORT}

# PROD IMAGE LAYER 10: Accept the commit SHA at build time
# OPTION #1: Manual Build → docker build --build-arg GIT_SHA=$(git rev-parse HEAD) .
# OPTION #2: CI Build     → - uses: docker/build-push-action@v6, with: { build-args: "GIT_SHA=${{ github.sha }}" }
ARG GIT_SHA

# PROD IMAGE LAYER 11: Copy commit SHA into running container as env var (Observability Stack Must-Have)
ENV GIT_SHA=$GIT_SHA

# PROD IMAGE LAYER 12: Standard OCI label for the commit — registries & scanners read this one
LABEL org.opencontainers.image.revision=$GIT_SHA

# PROD IMAGE LAYER 13: Set the default command for starting container with "docker run"
# ENTRYPOINT + CMD split: dumb-init stays PID 1 even if K8s overrides args.
# In K8s manifests, override via "args:" only - "command:" would bypass dumb-init.
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "--import", "./instrument.js", "server.js"]

# NOTE: No HEALTHCHECK - Kubernetes ignores it. Health lives in the manifest probes.

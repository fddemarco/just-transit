# The web app as a container for Cloud Run (infra/gcp). Build from the repo root:
#   docker build -f apps/web/Dockerfile -t just-transit-web .
#   docker run -p 8080:8080 -e OTP_URL=fixture just-transit-web
# adapter-node bundles every package (they are all devDependencies), so the runtime image holds only the build output.
# Both base images are pinned by digest; Dependabot proposes updates. Keep both on the same Node major: Dependabot bumps
# the node tag but cannot rename the distroless image (nodejs26 -> nodejsNN), so change that one by hand.

FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
WORKDIR /src
# Dependencies first, so source changes reuse the install layer.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Node 25+ no longer ships Corepack, so install the pnpm that package.json's "packageManager" names with npm.
RUN npm install -g "$(node -p 'require("./package.json").packageManager')"
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
RUN pnpm install --frozen-lockfile
COPY packages/core packages/core
COPY apps/web apps/web
RUN pnpm --filter web build

# Distroless: Node and nothing else (no shell, no package manager), running as a non-root user.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661
WORKDIR /app
COPY --from=build /src/apps/web/build ./build
# Cloud Run sets PORT; it terminates TLS and forwards the original scheme in x-forwarded-proto.
ENV NODE_ENV=production PORT=8080 PROTOCOL_HEADER=x-forwarded-proto
EXPOSE 8080
CMD ["build"]

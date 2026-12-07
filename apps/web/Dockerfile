# The web app as a container for Cloud Run (infra/gcp). Build from the repo root:
#   docker build -f apps/web/Dockerfile -t just-transit-web .
#   docker run -p 8080:8080 -e OTP_URL=fixture just-transit-web
# adapter-node bundles every package (they are all devDependencies), so the runtime image holds only the build output.
# Both base images are pinned by digest; Dependabot proposes updates.

FROM node:22.23.5-trixie-slim@sha256:f0960f8dc047f358e3fb428f36ccba21732194fa5f0cac849f401e63e62fb9e6 AS build
WORKDIR /src
RUN corepack enable
# Dependencies first, so source changes reuse the install layer.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
RUN pnpm install --frozen-lockfile
COPY packages/core packages/core
COPY apps/web apps/web
RUN pnpm --filter web build

# Distroless: Node and nothing else (no shell, no package manager), running as a non-root user.
FROM gcr.io/distroless/nodejs22-debian13:nonroot@sha256:df9874dc88ade797f8d64afe03815591fc71eb3d8d4a86bf2bda04275b21dab1
WORKDIR /app
COPY --from=build /src/apps/web/build ./build
# Cloud Run sets PORT; it terminates TLS and forwards the original scheme in x-forwarded-proto.
ENV NODE_ENV=production PORT=8080 PROTOCOL_HEADER=x-forwarded-proto
EXPOSE 8080
CMD ["build"]

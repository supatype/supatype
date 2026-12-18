# ghcr.io/supatype/schema-compile: Supatype Cloud's schema compile, one request in, one answer out.
#
# Build from the repository root:
#   docker build -f packages/schema-extract/Dockerfile -t ghcr.io/supatype/schema-compile .
#
# The image carries the extractor and the one @supatype/types it depends on (in /app/node_modules); the
# project's own types version is not an input. It runs as a non-root user with a read-only root filesystem, no
# network and /tmp as the only place it writes. The entrypoint is the compile entry:
#   --request-dir <dir>   read the gzipped request parts from <dir> (Cloud mounts it read-only)
# with no argument it reads plain JSON from stdin. The answer is the last line of stdout.
#
# Config mode: a request that carries `config: { path }` also has that sent supatype.config.ts evaluated
# (src/compile-config.ts) and answers with it as plain JSON (`config`) or the reason there is none
# (`config_error`). The evaluation runs the TypeScript loader the CLI uses (tsx, a dependency of the
# package, so it is already in /app/node_modules) in a child with an empty environment and a time limit.
# It can import only the files sent and @supatype/* packages; the image carries @supatype/types,
# @supatype/shared and @supatype/schema-extract for that, and nothing else. supatype.local.config.* is
# never read.

FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ts-reset.d.ts ./
COPY scripts ./scripts
COPY packages/types ./packages/types
COPY packages/shared ./packages/shared
COPY packages/schema-extract ./packages/schema-extract
RUN pnpm install --frozen-lockfile --filter "@supatype/schema-extract..."
RUN pnpm --filter "@supatype/schema-extract..." build
RUN pnpm --filter @supatype/schema-extract deploy --legacy --prod /out

FROM node:22-bookworm-slim
COPY --from=build /out /app
ENV NODE_ENV=production \
    TMPDIR=/tmp
USER 65532:65532
WORKDIR /tmp
ENTRYPOINT ["node", "/app/bin/supatype-schema-compile.js"]

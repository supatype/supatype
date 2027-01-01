# ghcr.io/supatype/schema-compile: Supatype Cloud's schema compile, one request in, one answer out.
#
# Build from the repository root:
#   docker build -f packages/schema-extract/Dockerfile -t ghcr.io/supatype/schema-compile .
#
# A compile that asks for it also prints the project's generated client, and a models-only request
# prints models.ts from an admin document. @supatype/client and @supatype/common are built for their
# types alone, and @supatype/cli to build the feature package: none of the three is in the image.
#
# The image carries the extractor and the one @supatype/types it depends on (in /app/node_modules); the
# project's own types version is not an input. Beside them is @supatype/stripe as it is published, so a
# sent schema can use it (src/compile-packages.ts): its files are read and never run, and are not
# installed with their own dependencies. It runs as a non-root user with a read-only root filesystem, no
# network and /tmp as the only place it writes. The entrypoint is the compile entry:
#   --request-dir <dir>   read the gzipped request parts from <dir> (Cloud mounts it read-only)
# with no argument it reads plain JSON from stdin. The answer is the last line of stdout.
#
# Config mode: a request that carries `config: { path }` and no `entry` has that sent supatype.config.ts
# evaluated (src/compile-config.ts) and answers { ok, configOnly, config } (plain JSON) or { ok,
# configOnly, config_error }. A request with an entry never evaluates a config (it is refused), so the
# run that prints the AST runs none of the repo's code. When the evaluation ends, every process it
# started is killed (this program is pid 1 in the Job, so everything else is the config's) before the
# answer is printed. The evaluation runs the TypeScript loader the CLI uses (tsx, a dependency of the
# package, so it is already in /app/node_modules) in a child with an empty environment and a time limit.
# It can import only the files sent and @supatype/* packages; the image carries @supatype/types,
# @supatype/shared and @supatype/schema-extract for that, and nothing else. supatype.local.config.* is
# never read.

FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ts-reset.d.ts ./
COPY scripts ./scripts
# What the CLI's build writes into its source from.
COPY release ./release
COPY docs/llms-full.txt ./docs/
COPY packages/functions-worker ./packages/functions-worker
COPY packages/cli ./packages/cli
COPY packages/stripe ./packages/stripe
COPY packages/types ./packages/types
COPY packages/shared ./packages/shared
COPY packages/client ./packages/client
COPY packages/common ./packages/common
COPY packages/schema-extract ./packages/schema-extract
RUN pnpm install --frozen-lockfile --filter "@supatype/schema-extract..." --filter "@supatype/stripe..."
RUN pnpm --filter "@supatype/schema-extract..." --filter "@supatype/stripe..." build
RUN pnpm --filter @supatype/schema-extract deploy --legacy --prod /out
# Packed, so the image holds the files npm would install and no others.
RUN pnpm -C packages/stripe pack --pack-destination /tmp/pack \
    && mkdir -p /out/node_modules/@supatype/stripe \
    && tar -xzf /tmp/pack/*.tgz -C /out/node_modules/@supatype/stripe --strip-components=1

FROM node:22-bookworm-slim
COPY --from=build /out /app
ENV NODE_ENV=production \
    TMPDIR=/tmp
USER 65532:65532
WORKDIR /tmp
ENTRYPOINT ["node", "/app/bin/supatype-schema-compile.js"]

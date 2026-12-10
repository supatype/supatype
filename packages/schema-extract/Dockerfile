# ghcr.io/supatype/schema-compile: Supatype Cloud's schema compile, one request in, one answer out.
#
# Build from the repository root:
#   docker build -f packages/schema-extract/Dockerfile -t ghcr.io/supatype/schema-compile .
#
# The image carries the extractor and every @supatype/types version in types-versions.json, each in
# /opt/supatype-types/<version>. It runs as a non-root user with a read-only root filesystem, no
# network and /tmp as the only place it writes. The entrypoint is the compile entry:
#   --request-dir <dir>   read the gzipped request parts from <dir> (Cloud mounts it read-only)
# with no argument it reads plain JSON from stdin. The answer is the last line of stdout.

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

FROM node:22-bookworm-slim AS types
WORKDIR /opt/supatype-types
COPY packages/schema-extract/types-versions.json /tmp/types-versions.json
RUN set -eu; \
    for version in $(node -e 'for (const v of JSON.parse(require("fs").readFileSync("/tmp/types-versions.json", "utf8"))) console.log(v)'); do \
      npm install --prefix "/opt/supatype-types/${version}" --ignore-scripts --no-audit --no-fund --no-package-lock "@supatype/types@${version}"; \
    done

FROM node:22-bookworm-slim
COPY --from=build /out /app
COPY --from=types /opt/supatype-types /opt/supatype-types
ENV SUPATYPE_TYPES_ROOT=/opt/supatype-types \
    NODE_ENV=production \
    TMPDIR=/tmp
USER 65532:65532
WORKDIR /tmp
ENTRYPOINT ["node", "/app/bin/supatype-schema-compile.js"]

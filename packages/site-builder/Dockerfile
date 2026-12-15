# ghcr.io/supatype/site-build: Supatype Cloud's pinned site builder.
#
# Build from the repository root:
#   docker build -f packages/site-builder/Dockerfile -t ghcr.io/supatype/site-build .
#
# The image carries Node LTS, pnpm, npm, yarn and bun, the compiled Supatype CLI at
# /app/bin/supatype, and this package's entrypoint. Cloud mounts a request directory, a secrets
# directory and an output directory; see packages/site-builder/README.md for the JSON contract.
# It runs as a non-root user with a read-only root filesystem and writes only under TMPDIR and the
# mounted output directory.

FROM oven/bun:1.4.5 AS bun

FROM node:22-bookworm-slim AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ts-reset.d.ts ./
COPY scripts ./scripts
COPY release/images.json ./release/images.json
COPY docs/llms-full.txt ./docs/llms-full.txt
COPY packages/functions-worker ./packages/functions-worker
COPY packages/types ./packages/types
COPY packages/shared ./packages/shared
COPY packages/schema-extract ./packages/schema-extract
COPY packages/client ./packages/client
COPY packages/common ./packages/common
COPY packages/cli ./packages/cli
COPY packages/site-builder ./packages/site-builder
RUN pnpm install --frozen-lockfile --filter "@supatype/site-builder..."
RUN pnpm --filter "@supatype/site-builder..." build
RUN pnpm --filter @supatype/site-builder deploy --legacy --prod /out
# Ink imports react-devtools-core only when DEV=true; the bundle still needs the module present.
RUN mkdir -p /repo/node_modules/react-devtools-core \
    && printf '{"name":"react-devtools-core","version":"0.0.0","main":"index.js"}\n' > /repo/node_modules/react-devtools-core/package.json \
    && printf 'export default { connectToDevTools() {} }\n' > /repo/node_modules/react-devtools-core/index.js
RUN bun build /repo/packages/cli/dist/main.js --compile \
    --no-compile-autoload-dotenv --no-compile-autoload-bunfig \
    --compile-autoload-package-json --target=bun-linux-x64 \
    --outfile /out/bin/supatype

FROM node:22-bookworm-slim
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx \
    && npm install -g pnpm@10.6.0 \
    && apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /out /app
ENV HOME=/tmp \
    TMPDIR=/tmp \
    NODE_ENV=production \
    npm_config_cache=/tmp/.npm \
    XDG_CACHE_HOME=/tmp/.cache
USER 65532:65532
WORKDIR /tmp
ENTRYPOINT ["node", "/app/bin/supatype-site-build.js"]

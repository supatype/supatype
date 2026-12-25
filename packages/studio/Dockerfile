FROM node:22-slim AS builder
WORKDIR /build
# Self-host serves Studio behind Kong at /studio/, so the SPA must be built with
# that base path (assets + router base). Override to "/" to serve Studio at root.
ARG VITE_BASE_PATH=/studio/
ENV VITE_BASE_PATH=$VITE_BASE_PATH
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY packages/studio/ packages/studio/
# Studio's workspace dependencies, transitively: @supatype/react (OAuth consent) pulls in common
# and ui, ui and Studio pull in the rich text editor, and all of them pull in client and types
# (the auth provider names).
COPY packages/client/ packages/client/
COPY packages/types/ packages/types/
COPY packages/common/ packages/common/
COPY packages/editor/ packages/editor/
COPY packages/ui/ packages/ui/
COPY packages/react/ packages/react/
# @supatype/visual-editor: the sample site page of the Galley demo runs its bridge.
COPY packages/visual-editor/ packages/visual-editor/
# @supatype/shared: the model MCP docs tab imports its app tool statement. It is resolved from
# its built dist (package.json exports), which the filtered build below produces first.
COPY packages/shared/ packages/shared/
RUN corepack enable pnpm && pnpm install --frozen-lockfile --filter "@supatype/studio..."
RUN pnpm --filter "@supatype/studio..." build

FROM nginx:alpine
RUN echo "worker_processes 1;" > /etc/nginx/nginx.conf.d_worker \
    && sed -i 's/worker_processes.*;/worker_processes 1;/' /etc/nginx/nginx.conf
COPY --chmod=0644 packages/studio/LICENSE /LICENSE
COPY --from=builder /build/packages/studio/dist-app /usr/share/nginx/html
COPY --from=builder /build/packages/studio/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 3002

# At runtime, write config.js with the cloud config JSON, then start nginx
ENV SUPATYPE_CLOUD_JSON=""
CMD ["/bin/sh", "-c", "printf 'window.__SUPATYPE_CLOUD__ = %s;\\n' \"${SUPATYPE_CLOUD_JSON:-undefined}\" > /usr/share/nginx/html/config.js && nginx -g 'daemon off;'"]

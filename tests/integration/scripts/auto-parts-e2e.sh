#!/usr/bin/env bash
# The two-line promise of @supatype/react/auto, in a project made by `supatype init`.
#
# Makes a project with `init`, gives it one model, installs @supatype/react from the packed build
# (`pnpm pack` tarballs, as an app installs it), starts `supatype dev`, then renders
# <AutoTable model="post" /> and <AutoForm model="post" /> and nothing else
# (tests/e2e/auto-parts/check.mjs): the rows are listed, a record is created through the form, and
# a table drawn afterwards lists it. The row is also read back from Postgres.
#
# Usage:
#   bash tests/integration/scripts/auto-parts-e2e.sh
#
# Environment:
#   SUPATYPE_E2E_PROJECT     names the compose project for this run (default auto-parts)
#   SUPATYPE_KONG_PORT       gateway port (default 18479)
#   AUTO_PARTS_DB_PORT       host port for Postgres (default 54479)
#   AUTO_PARTS_CLI           the CLI to test (default this checkout's)
#   AUTO_PARTS_ENGINE_BIN    optional local engine binary, written into overrides.engine
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../../.." && pwd)"
E2E_DIR="$ROOT_DIR/tests/e2e/auto-parts"
NAME="auto-parts"
STATE_DIR="$E2E_DIR/.state"
PROJECT_DIR="$STATE_DIR/$NAME"
TARBALLS="$STATE_DIR/tarballs"
export SUPATYPE_KONG_PORT="${SUPATYPE_KONG_PORT:-18479}"
AUTO_PARTS_CLI="${AUTO_PARTS_CLI:-$ROOT_DIR/packages/cli/bin/supatype.js}"
DB_PORT="${AUTO_PARTS_DB_PORT:-54479}"
BASE_URL="http://127.0.0.1:${SUPATYPE_KONG_PORT}"
DEV_LOG="$STATE_DIR/dev.log"

source "$SCRIPT_DIR/lib/http-wait.sh"
source "$SCRIPT_DIR/lib/env-file.sh"
source "$SCRIPT_DIR/lib/e2e-project.sh"
source "$SCRIPT_DIR/lib/compose-reset.sh"
source "$SCRIPT_DIR/lib/engine-override.sh"

DEV_PID=""
cleanup() {
  if [[ -n "$DEV_PID" ]]; then kill "$DEV_PID" 2>/dev/null || true; wait "$DEV_PID" 2>/dev/null || true; fi
  if e2e_project_claimed; then remove_compose_project "$E2E_COMPOSE_PROJECT"; fi
  e2e_project_release
}
trap cleanup EXIT INT TERM

[[ -f "$AUTO_PARTS_CLI" ]] || { echo "ERROR: CLI not found at $AUTO_PARTS_CLI, run 'pnpm build' first" >&2; exit 1; }
cli() { (cd "$PROJECT_DIR" && node "$AUTO_PARTS_CLI" "$@"); }

echo "==> A project made by init"
rm -rf "$STATE_DIR"
mkdir -p "$STATE_DIR" "$TARBALLS"
(cd "$STATE_DIR" && node "$AUTO_PARTS_CLI" init "$NAME" --defaults --no-install --no-admin >/dev/null)
[[ -f "$PROJECT_DIR/supatype.config.ts" ]] || { echo "ERROR: init did not create $PROJECT_DIR" >&2; exit 1; }
e2e_project_use "$PROJECT_DIR" "$NAME"
# Each run generates a fresh POSTGRES_PASSWORD, so a volume left by an earlier run would reject it.
remove_compose_project "$E2E_COMPOSE_PROJECT"
cat >"$PROJECT_DIR/schema/index.ts" <<'TS'
import type { Model, Optional, Public, UUID } from "@supatype/types"

/** The one model: anyone may read and write it, so the check needs no sign-in. */
export type Post = Model<{
  id: UUID
  title: string
  body: Optional<string>
  published: boolean
}, {
  access: {
    read: Public
    create: Public
    update: Public
    delete: Public
  }
}>
TS
env_file_set "$PROJECT_DIR/.env" SUPATYPE_KONG_PORT "${SUPATYPE_KONG_PORT}"
grep -q '^SUPATYPE_DEV_DB_PORT=' "$PROJECT_DIR/.env" || env_file_set "$PROJECT_DIR/.env" SUPATYPE_DEV_DB_PORT "${DB_PORT}"
if [[ -n "${AUTO_PARTS_ENGINE_BIN:-}" ]]; then
  set_engine_override "$PROJECT_DIR/supatype.config.ts" "$AUTO_PARTS_ENGINE_BIN"
fi
cli generate
[[ -f "$PROJECT_DIR/supatype/generated/models.ts" ]] || { echo "ERROR: generate wrote no models.ts" >&2; exit 1; }

echo "==> Installing @supatype/react from the packed build"
# `shared` is packed because `common` imports from it, and `editor` because `ui` and `react` do: one
# left out is installed from the last release instead, or not found when it has none.
PACKED="shared types client common editor ui react"
for pkg in $PACKED; do
  (cd "$ROOT_DIR/packages/$pkg" && pnpm pack --pack-destination "$TARBALLS" >/dev/null)
done
# The project takes the packed packages and React; the CLI under test runs from this checkout, so
# it and the registry-only `prepare` hook are dropped. jsdom is the major packages/react tests with.
TARBALLS="$TARBALLS" PACKED="$PACKED" REACT_PACKAGE="$ROOT_DIR/packages/react/package.json" node -e '
  const fs = require("fs"), path = require("path")
  const dir = process.env.TARBALLS
  const file = (name) => "file:" + path.join(dir, fs.readdirSync(dir).find((f) => f.startsWith("supatype-" + name + "-"))).split(path.sep).join("/")
  const names = process.env.PACKED.split(" ")
  const specs = Object.fromEntries(names.map((n) => [`@supatype/${n}`, file(n)]))
  const jsdom = JSON.parse(fs.readFileSync(process.env.REACT_PACKAGE, "utf8")).devDependencies.jsdom
  const pkgFile = process.argv[1]
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
  delete pkg.scripts.prepare
  delete pkg.devDependencies["@supatype/cli"]
  pkg.dependencies = { ...pkg.dependencies, "@supatype/client": specs["@supatype/client"], "@supatype/react": specs["@supatype/react"], react: "19.2.0", "react-dom": "19.2.0" }
  pkg.devDependencies = { ...pkg.devDependencies, "@supatype/types": specs["@supatype/types"], jsdom }
  pkg.overrides = specs
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2))' "$PROJECT_DIR/package.json"
(cd "$PROJECT_DIR" && npm install --no-audit --no-fund --ignore-scripts >"$STATE_DIR/npm-install.log" 2>&1) \
  || { tail -30 "$STATE_DIR/npm-install.log"; echo "ERROR: npm install failed" >&2; exit 1; }
[[ -f "$PROJECT_DIR/node_modules/@supatype/react/dist/auto/index.js" ]] \
  || { echo "ERROR: the packed @supatype/react has no ./auto entry" >&2; exit 1; }

echo "==> supatype dev"
(cd "$PROJECT_DIR" && exec node "$AUTO_PARTS_CLI" dev --stream >"$DEV_LOG" 2>&1) &
DEV_PID=$!
dev_ready() { grep -q "Press Ctrl+C" "$DEV_LOG" && http_ok "$BASE_URL/auth/v1/health"; }
if ! wait_until 600 "the auto-parts stack" dev_ready; then
  tail -40 "$DEV_LOG"
  exit 1
fi

pg() {
  local pw db
  pw="$(env_file_value "$PROJECT_DIR/.env" POSTGRES_PASSWORD)"
  db="$(env_file_value "$PROJECT_DIR/.env" POSTGRES_DB)"
  docker exec -e PGPASSWORD="$pw" "${E2E_COMPOSE_PROJECT}-db-1" psql -h 127.0.0.1 -U supatype_admin -d "$db" -X -A -t -q -v ON_ERROR_STOP=1 -c "$1"
}
pg "insert into public.post (id, title, published) values (gen_random_uuid(), 'Alpha post', true), (gen_random_uuid(), 'Beta post', false)"

echo "==> The two lines"
# The generated file is TypeScript; the check reads it as a module without a compile step.
sed 's/ as const$//' "$PROJECT_DIR/supatype/generated/models.ts" >"$PROJECT_DIR/models.mjs"
cp "$E2E_DIR/check.mjs" "$PROJECT_DIR/check.mjs"
(cd "$PROJECT_DIR" \
  && SUPATYPE_URL="$BASE_URL" ANON_KEY="$(env_file_value "$PROJECT_DIR/.env" ANON_KEY)" SEEDED_TITLES="Alpha post,Beta post" node check.mjs)

echo "==> The record is in Postgres"
count="$(pg "select count(*) from public.post where title like 'Created by the form %'")"
[[ "$count" == 1 ]] || { echo "ERROR: expected 1 record from the form, found $count" >&2; exit 1; }
echo "ok"

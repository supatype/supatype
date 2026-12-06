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
#   SUPATYPE_KONG_PORT      gateway port (default 18479)
#   AUTO_PARTS_DB_PORT      host port for Postgres (default 54479)
#   AUTO_PARTS_PROJECT_NAME project and compose name suffix (default auto-parts)
#   MASKING_CLI             the CLI to test (default this checkout's)
#   MASKING_ENGINE_BIN      optional local engine binary, written into overrides.engine
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../../.." && pwd)"
E2E_DIR="$ROOT_DIR/tests/e2e/auto-parts"
NAME="${AUTO_PARTS_PROJECT_NAME:-auto-parts}"
STATE_DIR="$E2E_DIR/.state"
PROJECT_DIR="$STATE_DIR/$NAME"
TARBALLS="$STATE_DIR/tarballs"
export SUPATYPE_KONG_PORT="${SUPATYPE_KONG_PORT:-18479}"
MASKING_CLI="${MASKING_CLI:-$ROOT_DIR/packages/cli/bin/supatype.js}"
DB_PORT="${AUTO_PARTS_DB_PORT:-54479}"
COMPOSE_PROJECT="supatype-${NAME}"
BASE_URL="http://127.0.0.1:${SUPATYPE_KONG_PORT}"
DEV_LOG="$STATE_DIR/dev.log"
PACKAGES=(types client common ui react)

source "$SCRIPT_DIR/lib/http-wait.sh"
source "$SCRIPT_DIR/lib/env-file.sh"

DEV_PID=""
cleanup() {
  if [[ -n "$DEV_PID" ]]; then kill "$DEV_PID" 2>/dev/null || true; wait "$DEV_PID" 2>/dev/null || true; fi
  docker compose -p "$COMPOSE_PROJECT" down -v --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

[[ -f "$MASKING_CLI" ]] || { echo "ERROR: CLI not found at $MASKING_CLI, run 'pnpm build' first" >&2; exit 1; }
cli() { (cd "$PROJECT_DIR" && node "$MASKING_CLI" "$@"); }

echo "==> A project made by init"
docker compose -p "$COMPOSE_PROJECT" down -v --remove-orphans >/dev/null 2>&1 || true
rm -rf "$STATE_DIR"
mkdir -p "$STATE_DIR" "$TARBALLS"
(cd "$STATE_DIR" && node "$MASKING_CLI" init "$NAME" --defaults --no-install --no-admin >/dev/null)
[[ -f "$PROJECT_DIR/supatype.config.ts" ]] || { echo "ERROR: init did not create $PROJECT_DIR" >&2; exit 1; }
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
if [[ -n "${MASKING_ENGINE_BIN:-}" ]]; then
  MASKING_ENGINE_BIN="$MASKING_ENGINE_BIN" node -e '
    const fs = require("fs"); const path = process.argv[1]
    const bin = process.env.MASKING_ENGINE_BIN.replace(/\\/g, "/")
    const before = fs.readFileSync(path, "utf8")
    const after = before.replace("defineConfig({", `defineConfig({\n  overrides: { engine: ${JSON.stringify(bin)} },`)
    if (after === before) { console.error("could not set overrides.engine"); process.exit(1) }
    fs.writeFileSync(path, after)' "$PROJECT_DIR/supatype.config.ts"
fi
cli generate
[[ -f "$PROJECT_DIR/supatype/generated/models.ts" ]] || { echo "ERROR: generate wrote no models.ts" >&2; exit 1; }

echo "==> Installing @supatype/react from the packed build"
for pkg in "${PACKAGES[@]}"; do
  (cd "$ROOT_DIR/packages/$pkg" && pnpm pack --pack-destination "$TARBALLS" >/dev/null)
done
# The project takes the packed packages and React; the CLI under test runs from this checkout, so
# it and the registry-only `prepare` hook are dropped.
TARBALLS="$TARBALLS" node -e '
  const fs = require("fs"), path = require("path")
  const dir = process.env.TARBALLS
  const file = (name) => "file:" + path.join(dir, fs.readdirSync(dir).find((f) => f.startsWith("supatype-" + name + "-"))).split(path.sep).join("/")
  const names = ["types", "client", "common", "ui", "react"]
  const specs = Object.fromEntries(names.map((n) => ["@supatype/" + n, file(n)]))
  const pkgFile = process.argv[1]
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
  delete pkg.scripts.prepare
  delete pkg.devDependencies["@supatype/cli"]
  pkg.dependencies = { ...pkg.dependencies, "@supatype/client": specs["@supatype/client"], "@supatype/react": specs["@supatype/react"], react: "19.2.0", "react-dom": "19.2.0" }
  pkg.devDependencies = { ...pkg.devDependencies, "@supatype/types": specs["@supatype/types"], jsdom: "^26.1.0" }
  pkg.overrides = specs
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2))' "$PROJECT_DIR/package.json"
(cd "$PROJECT_DIR" && npm install --no-audit --no-fund --ignore-scripts >"$STATE_DIR/npm-install.log" 2>&1) \
  || { tail -30 "$STATE_DIR/npm-install.log"; echo "ERROR: npm install failed" >&2; exit 1; }
[[ -f "$PROJECT_DIR/node_modules/@supatype/react/dist/auto/index.js" ]] \
  || { echo "ERROR: the packed @supatype/react has no ./auto entry" >&2; exit 1; }

echo "==> supatype dev"
(cd "$PROJECT_DIR" && exec node "$MASKING_CLI" dev --stream >"$DEV_LOG" 2>&1) &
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
  docker exec -e PGPASSWORD="$pw" "${COMPOSE_PROJECT}-db-1" psql -h 127.0.0.1 -U supatype_admin -d "$db" -X -A -t -q -v ON_ERROR_STOP=1 -c "$1"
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

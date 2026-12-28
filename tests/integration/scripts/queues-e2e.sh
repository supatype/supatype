#!/usr/bin/env bash
# Queues, end to end, on a self-hosted stack started the way a self-host user starts one:
# `supatype init`, a schema with `Queue<>` and its handler function, `self-host compose up`,
# `supatype push`. Then queues/queues.test.ts drives it through @supatype/client with the types the
# push generated, and through the reads Studio's Queues pages make.
#
# Queues need a server with the queue dispatcher, engine 0.19.0 and pg_topics 0.2.1
# (supatype/postgres 20.7.0). Release pins older than that fail here, which is the point: a release
# must not ship queues it cannot run. SUPATYPE_{SERVER,ENGINE,POSTGRES}_IMAGE name other builds.
#
# Usage:
#   bash tests/integration/scripts/queues-e2e.sh
#
# SUPATYPE_KONG_PORT, SUPATYPE_DB_PORT, SUPATYPE_SERVER_PORT and SUPATYPE_SEAWEEDFS_PORT move its
# ports, SUPATYPE_E2E_PROJECT names the compose project, and SUPATYPE_E2E_KEEP=1 leaves it up.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INTEGRATION_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$INTEGRATION_DIR/../.." && pwd)"
SUITE_DIR="$INTEGRATION_DIR/queues"
PROJECT_DIR="$SUITE_DIR/queues-e2e"
CLI_BIN="$ROOT_DIR/packages/cli/bin/supatype.js"
KONG_PORT="${SUPATYPE_KONG_PORT:-18473}"
BASE_URL="http://127.0.0.1:${KONG_PORT}"
ADMIN_EMAIL="queues-admin@example.com"
ADMIN_PASSWORD="queues-e2e-admin-password-12"
# A self-host stack publishes Postgres on 5432 for the length of a command, where a developer's own
# database often listens.
export SUPATYPE_DB_PORT="${SUPATYPE_DB_PORT:-55432}"

source "$SCRIPT_DIR/lib/http-wait.sh"
source "$SCRIPT_DIR/lib/e2e-project.sh"
source "$SCRIPT_DIR/lib/env-file.sh"
source "$SCRIPT_DIR/lib/image-build.sh"

fail() { echo "  FAIL $1" >&2; exit 1; }

cleanup() {
  local status=$?
  echo ""
  if [[ "$status" -ne 0 ]] && e2e_project_claimed; then
    for service in server functions-worker realtime; do
      echo "--- last 60 lines: $service ---"
      docker logs --tail 60 "${E2E_COMPOSE_PROJECT}-${service}-1" 2>&1 || true
    done
  fi
  if [[ "${SUPATYPE_E2E_KEEP:-}" == "1" ]]; then
    echo "==> teardown skipped (SUPATYPE_E2E_KEEP=1); stack left at $BASE_URL"
  else
    echo "==> teardown"
    e2e_project_down
  fi
  e2e_project_release
}
trap cleanup EXIT
trap 'exit 130' INT TERM

[[ -f "$CLI_BIN" ]] || fail "CLI not found at $CLI_BIN, run 'pnpm build' first"

echo "==> Building realtime and the functions worker from this checkout"
REALTIME_IMAGE="${SUPATYPE_REALTIME_IMAGE:-supatype/realtime:ci-dev}"
WORKER_IMAGE="${SUPATYPE_FUNCTIONS_WORKER_IMAGE:-supatype/functions-worker:ci-dev}"
build_unless_given "${SUPATYPE_REALTIME_IMAGE:-}" "$REALTIME_IMAGE" -f "$ROOT_DIR/packages/realtime/Dockerfile" "$ROOT_DIR"
build_unless_given "${SUPATYPE_FUNCTIONS_WORKER_IMAGE:-}" "$WORKER_IMAGE" "$ROOT_DIR/packages/functions-worker"

echo "==> Creating a project"
# Before the project is removed, so a second run in this checkout is refused and not destroyed.
e2e_lock "$SUITE_DIR"
rm -rf "$PROJECT_DIR"
(cd "$SUITE_DIR" && node "$CLI_BIN" init queues-e2e --defaults --no-install \
  --admin-email "$ADMIN_EMAIL" --admin-password "$ADMIN_PASSWORD" >/dev/null)
e2e_project_use "$PROJECT_DIR" queues-e2e
mkdir -p "$PROJECT_DIR/functions"
cp "$SUITE_DIR/schema.ts" "$PROJECT_DIR/schema/index.ts"
cp "$SUITE_DIR/functions/"*.ts "$PROJECT_DIR/functions/"

ENV_FILE="$PROJECT_DIR/.env"
env_file_set "$ENV_FILE" SUPATYPE_KONG_PORT "$KONG_PORT"
env_file_set "$ENV_FILE" API_EXTERNAL_URL "http://localhost:${KONG_PORT}"
env_file_set "$ENV_FILE" SUPATYPE_REALTIME_IMAGE "$REALTIME_IMAGE"
env_file_set "$ENV_FILE" SUPATYPE_FUNCTIONS_WORKER_IMAGE "$WORKER_IMAGE"
for key in SUPATYPE_DB_PORT SUPATYPE_SERVER_PORT SUPATYPE_SEAWEEDFS_PORT SUPATYPE_POSTGRES_IMAGE \
  SUPATYPE_SERVER_IMAGE SUPATYPE_ENGINE_IMAGE SUPATYPE_STORAGE_IMAGE SUPATYPE_STUDIO_IMAGE \
  SUPATYPE_CONTROL_PLANE_IMAGE; do
  if [[ -n "${!key:-}" ]]; then env_file_set "$ENV_FILE" "$key" "${!key}"; fi
done

cli() { (cd "$PROJECT_DIR" && node "$CLI_BIN" "$@"); }

echo "==> self-host compose up"
cli self-host compose up
ready() { http_ok "$BASE_URL/auth/v1/health"; }
wait_until 180 "$BASE_URL/auth/v1/health" ready || fail "the stack never became ready"

# What a push records, read through the database container: the migrations applied, which objects
# the queues are (a rebuild gives a table or function a new oid, or a table a new file) and the rows
# of queues.config. The engine re-asserts the queue functions on every push by design, so their
# row versions move and are not compared.
ledger() {
  docker exec -e PGPASSWORD="$(env_file_value "$ENV_FILE" POSTGRES_PASSWORD)" "${E2E_COMPOSE_PROJECT}-db-1" \
    psql -U "$(env_file_value "$ENV_FILE" POSTGRES_USER)" -d "$(env_file_value "$ENV_FILE" POSTGRES_DB)" -tAc \
    "SELECT (SELECT count(*) FROM _supatype.migrations),
            (SELECT string_agg(oid::text, ',' ORDER BY oid) FROM pg_proc WHERE pronamespace = 'queues'::regnamespace),
            (SELECT string_agg(oid::text || ':' || relfilenode::text, ',' ORDER BY oid) FROM pg_class WHERE relnamespace = 'queues'::regnamespace),
            (SELECT string_agg(c::text || c.xmin::text, ',' ORDER BY queue) FROM queues.config c)"
}

echo "==> First push"
cli push --yes
first="$(ledger)"
[[ "$first" != 0\|* ]] || fail "the push recorded no migration"

echo "==> Second push, with nothing changed"
second_out="$(cli push --yes 2>&1)" || { echo "$second_out"; fail "the second push failed"; }
echo "$second_out"
[[ "$second_out" == *"Schema up to date"* ]] || fail "the second push did not say the schema is up to date"
second="$(ledger)"
# pg_topics materializes a queue's message partitions in the queues schema on its own clock, so new
# pg_class objects can appear between the two reads with no push behind them. What a second push must
# not do is rebuild or rewrite an object the first push already made: every oid:relfilenode from the
# first read must still be present after the second. New entries are pg_topics, not the push.
# Migrations, the queue functions and queues.config must match exactly.
IFS='|' read -r mig1 proc1 class1 conf1 <<<"$first"
IFS='|' read -r mig2 proc2 class2 conf2 <<<"$second"
[[ "$mig2" == "$mig1" ]] || fail "the second push added a migration: before $mig1, after $mig2"
[[ "$proc2" == "$proc1" ]] || fail "the second push changed the queue functions: before $proc1, after $proc2"
[[ "$conf2" == "$conf1" ]] || fail "the second push changed queues.config: before $conf1, after $conf2"
missing=""
IFS=',' read -ra first_objects <<<"$class1"
for obj in "${first_objects[@]}"; do
  [[ ",$class2," == *",$obj,"* ]] || missing="$missing $obj"
done
[[ -z "$missing" ]] || fail "the second push rebuilt or rewrote queue objects:$missing (before $class1, after $class2)"
echo "  ok   no migration, no queue object rebuilt, queues.config untouched"

echo "==> Types the push generated, checked against the test"
(cd "$INTEGRATION_DIR" && pnpm exec tsc -p queues/tsconfig.json --noEmit) || fail "the test does not typecheck"

echo "==> Queues through the client, the handler and Studio's reads"
SUPATYPE_URL="$BASE_URL" \
  SUPATYPE_ANON_KEY="$(env_file_value "$ENV_FILE" ANON_KEY)" \
  SUPATYPE_SERVICE_ROLE_KEY="$(env_file_value "$ENV_FILE" SERVICE_ROLE_KEY)" \
  QUEUES_ADMIN_EMAIL="$ADMIN_EMAIL" QUEUES_ADMIN_PASSWORD="$ADMIN_PASSWORD" \
  bash -c 'cd "$1" && pnpm exec node --import tsx/esm --test --test-reporter=spec queues/queues.test.ts' _ "$INTEGRATION_DIR" \
  || fail "the queue tests failed"

echo ""
echo "PASS: queues hold on a self-hosted stack"

#!/usr/bin/env bash
# Integration test runner.
#
# Usage:
#   ./scripts/integration-test.sh [--skip-build] [--skip-docker-build]
#
# Environment variables (all optional, override auto-detection):
#   SUPATYPE_ENGINE        Path to local engine binary
#   SUPATYPE_SERVER        Path to local server binary
#   SUPATYPE_POSTGRES_DIR  Path to local Postgres installation directory
#   SUPATYPE_ANON_KEY      Anon key for tests (default: integration-anon-key)
#   SUPATYPE_KONG_PORT     Gateway port (default: what `supatype dev` picks, from 18473); the
#                          tests follow it
#   SUPATYPE_DEV_DB_PORT   Host port for Postgres (default: the first free one from 54329)
#   SUPATYPE_STUDIO_DEV_PORT  Studio dev server port (default 3002)
#   SUPATYPE_E2E_PROJECT   Compose project name for this run (default supatype-integration, so
#                          supatype-supatype-integration). With the ports above, a run from another
#                          checkout can go beside this one. See lib/e2e-project.sh.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INTEGRATION_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$INTEGRATION_DIR/../.." && pwd)"
source "$SCRIPT_DIR/lib/http-wait.sh"
source "$SCRIPT_DIR/lib/e2e-project.sh"
source "$SCRIPT_DIR/lib/pinned-image.sh"

resolve_engine_binary() {
  local base="$ROOT_DIR/../supatype-schema-engine/target/release/supatype-engine"
  if [[ -f "${base}.exe" ]]; then
    echo "${base}.exe"
  elif [[ -f "$base" ]]; then
    echo "$base"
  fi
}

resolve_server_binary() {
  local auth_dir="$ROOT_DIR/../supatype-auth"
  if [[ -f "$auth_dir/supatype-server.exe" ]]; then
    echo "$auth_dir/supatype-server.exe"
  elif [[ -f "$auth_dir/supatype-server" ]]; then
    echo "$auth_dir/supatype-server"
  fi
}

SKIP_BUILD=""
SKIP_DOCKER_BUILD=""
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=1 ;;
    --skip-docker-build) SKIP_DOCKER_BUILD=1 ;;
  esac
done

docker_build_image() {
  local label="$1"
  local tag="$2"
  shift 2
  if [[ -n "$SKIP_DOCKER_BUILD" ]] && docker image inspect "$tag" >/dev/null 2>&1; then
    echo "==> Skipping $label image build ($tag already exists)"
    return 0
  fi
  echo "==> Building $label image ($tag), may take several minutes..."
  docker build --progress=plain -t "$tag" "$@"
}

docker_pull_image() {
  local label="$1"
  local tag="$2"
  if docker image inspect "$tag" >/dev/null 2>&1; then
    echo "==> Using cached $label image ($tag)"
    return 0
  fi
  echo "==> Pulling $label image ($tag)..."
  docker pull "$tag"
}

SERVER_PID=""
SUPATYPE_PID=""

cleanup() {
  echo ""
  echo "==> Teardown"
  # A run refused at the lock or the project check started nothing, and the stack it would name
  # belongs to the run holding them.
  if e2e_project_claimed; then
    # Capture Postgres evidence before killing `supatype dev` (its shutdown runs compose down).
    if declare -F dump_compose_diagnostics >/dev/null 2>&1; then
      dump_compose_diagnostics || true
    fi
    stop_pid_bounded "$SUPATYPE_PID"
    if declare -F remove_compose_stack >/dev/null 2>&1; then
      remove_compose_stack || true
    fi
  fi
  e2e_project_release
  echo "  Done."
}
trap cleanup EXIT INT TERM

# ── Step 1: Build all components (unless --skip-build) ────────────────────────

if [[ -z "$SKIP_BUILD" ]]; then
  echo "==> Building packages"
  cd "$ROOT_DIR"
  pnpm build

  if [[ -d "$ROOT_DIR/../supatype-schema-engine" ]]; then
    echo "==> Building schema engine (Rust)"
    cd "$ROOT_DIR/../supatype-schema-engine"
    cargo build --release --quiet
    SUPATYPE_ENGINE="${SUPATYPE_ENGINE:-$(resolve_engine_binary)}"
  fi

  if [[ -d "$ROOT_DIR/../supatype-auth" ]]; then
    echo "==> Building supatype-server (Go)"
    cd "$ROOT_DIR/../supatype-auth"
    if [[ "$(uname -s)" == MINGW* || "$(uname -s)" == MSYS* || "$(uname -s)" == CYGWIN* ]]; then
      go build -o supatype-server.exe .
      SUPATYPE_SERVER="${SUPATYPE_SERVER:-$(resolve_server_binary)}"
    else
      go build -o /tmp/supatype-server-local .
      SUPATYPE_SERVER="${SUPATYPE_SERVER:-/tmp/supatype-server-local}"
    fi
  fi

  echo "==> Building @supatype/realtime"
  cd "$ROOT_DIR"
  pnpm --filter @supatype/realtime build

  cd "$INTEGRATION_DIR"
fi

# ── Step 2: Write supatype.local.config.ts (binary overrides) ─────────────────

echo "==> Configuring integration project"

export SUPATYPE_ENGINE="${SUPATYPE_ENGINE:-$(resolve_engine_binary)}"
export SUPATYPE_SERVER="${SUPATYPE_SERVER:-$(resolve_server_binary)}"
export SUPATYPE_REALTIME="${SUPATYPE_REALTIME:-$ROOT_DIR/packages/realtime/dist/main.js}"
export SUPATYPE_PROVIDER="${SUPATYPE_PROVIDER:-docker}"

# One run per checkout, taken before anything is written into it: overlapping runs share one
# .env, one database and fixed slugs. A run beside this one goes in another checkout, under its
# own SUPATYPE_E2E_PROJECT.
e2e_lock "$INTEGRATION_DIR"
node "$SCRIPT_DIR/write-local-config.mjs" "$INTEGRATION_DIR/supatype.local.config.ts"
e2e_project_use "$INTEGRATION_DIR" supatype-integration

# ── Step 3: Docker images + supatype dev ─────────────────────────────────────

# Force docker for integration (Windows Git Bash reports MINGW*, not Darwin).
export SUPATYPE_PROVIDER="${SUPATYPE_PROVIDER:-docker}"
BASE_URL="http://localhost:${SUPATYPE_KONG_PORT:-18473}"
export SUPATYPE_URL="$BASE_URL"

cd "$INTEGRATION_DIR"

COMPOSE_PROJECT="$E2E_COMPOSE_PROJECT"
COMPOSE_FILE="$INTEGRATION_DIR/.supatype/self-host/docker-compose.yml"

compose_args() {
  local args=(compose -p "$COMPOSE_PROJECT" --project-directory "$INTEGRATION_DIR" -f "$COMPOSE_FILE")
  if [[ -f "$INTEGRATION_DIR/.env" ]]; then
    args+=(--env-file "$INTEGRATION_DIR/.env")
  fi
  printf '%s\n' "${args[@]}"
}

# Dump every service's logs and state before compose down, so a CI failure can
# be diagnosed from the run alone.
#
# This used to capture only `db`, which meant a stack that failed anywhere else
# left no evidence at all: the gateway timing out looked identical whether Kong
# never started, the server refused its configuration, or an image failed to
# pull. Everything is also echoed inline, because the artifact upload has
# silently found nothing more than once and a log you cannot retrieve is not a
# log.
dump_compose_diagnostics() {
  local out="$INTEGRATION_DIR/.supatype/ci-logs"
  mkdir -p "$out"
  if [[ ! -f "$COMPOSE_FILE" ]]; then
    echo "  (no compose file, skip diagnostics)"
    return 0
  fi
  local args
  mapfile -t args < <(compose_args)
  echo "==> Dumping compose diagnostics to $out"

  docker "${args[@]}" ps -a >"$out/ps.txt" 2>&1 || true
  echo "--- compose ps ---"
  cat "$out/ps.txt" 2>/dev/null || true

  # Ordered so the most likely culprit for a gateway timeout comes first.
  local service
  for service in kong server realtime db postgrest storage control-plane studio functions-worker seaweedfs valkey; do
    docker "${args[@]}" logs --no-color --timestamps --tail 400 "$service" \
      >"$out/$service.log" 2>&1 || true
    if [[ -s "$out/$service.log" ]]; then
      echo "--- last 60 lines: $service ---"
      tail -n 60 "$out/$service.log" 2>/dev/null || true
    fi
  done

  dmesg -T 2>/dev/null | tail -n 100 >"$out/dmesg-tail.txt" || true
}

# compose_down <down-args...> - `docker compose down` for this run's stack, bounded: it can hang in CI.
compose_down() {
  local args
  mapfile -t args < <(compose_args)
  if command -v timeout >/dev/null 2>&1; then
    timeout 120 docker "${args[@]}" down "$@" >/dev/null 2>&1 || true
  else
    docker "${args[@]}" down "$@" >/dev/null 2>&1 || true
  fi
}

stop_compose_stack() {
  if [[ ! -f "$COMPOSE_FILE" ]]; then
    echo "  (no compose file, skip)"
    return 0
  fi
  local args
  mapfile -t args < <(compose_args)
  local running
  running="$(docker "${args[@]}" ps -q 2>/dev/null | wc -l | tr -d '[:space:]')"
  if [[ -z "$running" || "$running" == "0" ]]; then
    echo "  (compose stack not running, skip)"
    return 0
  fi
  echo "  Stopping $running container(s)..."
  compose_down --remove-orphans
  echo "  Compose stack stopped."
}

# The teardown, with the volumes. `supatype dev` stops the containers on its way out, so
# stop_compose_stack found nothing running and left the database volume behind, and the next run
# under the same project, from any checkout, started on that old database.
remove_compose_stack() {
  [[ -f "$COMPOSE_FILE" ]] || return 0
  compose_down -v --remove-orphans
  echo "  Compose stack and its volumes removed."
}

if [[ "$SUPATYPE_PROVIDER" == "docker" ]]; then
  echo "==> Preparing Docker images for integration (first run can take 15–30 min)..."
  echo "==> Stopping any existing compose stack..."
  stop_compose_stack
  PG_SRC=""
  if [[ -d "$ROOT_DIR/../supatype-postgres" ]]; then
    PG_SRC="$ROOT_DIR/../supatype-postgres"
  elif [[ -d "$ROOT_DIR/supatype-postgres" ]]; then
    PG_SRC="$ROOT_DIR/supatype-postgres"
  fi
  if [[ -n "$PG_SRC" ]]; then
    docker_build_image "postgres" "${SUPATYPE_POSTGRES_IMAGE:-supatype/postgres:ci-dev}" "$PG_SRC"
    export SUPATYPE_POSTGRES_IMAGE="${SUPATYPE_POSTGRES_IMAGE:-supatype/postgres:ci-dev}"
  else
    SUPATYPE_POSTGRES_IMAGE="${SUPATYPE_POSTGRES_IMAGE:-$(pinned_image postgres)}"
    export SUPATYPE_POSTGRES_IMAGE
    docker_pull_image "postgres" "$SUPATYPE_POSTGRES_IMAGE"
  fi
  ENGINE_SRC=""
  if [[ -d "$ROOT_DIR/../supatype-schema-engine" ]]; then
    ENGINE_SRC="$ROOT_DIR/../supatype-schema-engine"
  elif [[ -d "$ROOT_DIR/supatype-schema-engine" ]]; then
    ENGINE_SRC="$ROOT_DIR/supatype-schema-engine"
  fi
  if [[ -n "$ENGINE_SRC" ]]; then
    docker_build_image "schema-engine" "${SUPATYPE_ENGINE_IMAGE:-supatype/schema-engine:ci-dev}" "$ENGINE_SRC"
    export SUPATYPE_ENGINE_IMAGE="${SUPATYPE_ENGINE_IMAGE:-supatype/schema-engine:ci-dev}"
  else
    SUPATYPE_ENGINE_IMAGE="${SUPATYPE_ENGINE_IMAGE:-$(pinned_image engine)}"
    export SUPATYPE_ENGINE_IMAGE
    docker_pull_image "schema-engine" "$SUPATYPE_ENGINE_IMAGE"
  fi
  docker_build_image "realtime" "${SUPATYPE_REALTIME_IMAGE:-supatype/realtime:ci-dev}" \
    -f "$ROOT_DIR/packages/realtime/Dockerfile" "$ROOT_DIR"
  export SUPATYPE_REALTIME_IMAGE="${SUPATYPE_REALTIME_IMAGE:-supatype/realtime:ci-dev}"
  # Built, not pulled: the worker lives in this repo, so the stack should run this commit's copy
  # rather than whatever `:latest` on Docker Hub happens to be.
  docker_build_image "functions-worker" "${SUPATYPE_FUNCTIONS_WORKER_IMAGE:-supatype/functions-worker:ci-dev}" \
    -f "$ROOT_DIR/packages/functions-worker/Dockerfile" "$ROOT_DIR/packages/functions-worker"
  export SUPATYPE_FUNCTIONS_WORKER_IMAGE="${SUPATYPE_FUNCTIONS_WORKER_IMAGE:-supatype/functions-worker:ci-dev}"
  if [[ -d "$ROOT_DIR/../supatype-auth" ]]; then
    docker_build_image "server" "${SUPATYPE_SERVER_IMAGE:-supatype/server:ci-dev}" "$ROOT_DIR/../supatype-auth"
    export SUPATYPE_SERVER_IMAGE="${SUPATYPE_SERVER_IMAGE:-supatype/server:ci-dev}"
  else
    SUPATYPE_SERVER_IMAGE="${SUPATYPE_SERVER_IMAGE:-$(pinned_image server)}"
    export SUPATYPE_SERVER_IMAGE
    docker_pull_image "server" "$SUPATYPE_SERVER_IMAGE"
  fi
  echo "==> Building control-plane image for compose dev"
  if [[ -n "$SKIP_DOCKER_BUILD" ]] && docker image inspect "${SUPATYPE_CONTROL_PLANE_IMAGE:-supatype/control-plane:ci-dev}" >/dev/null 2>&1; then
    echo "==> Skipping control-plane image build (${SUPATYPE_CONTROL_PLANE_IMAGE:-supatype/control-plane:ci-dev} already exists)"
  else
    echo "==> Building control-plane image (${SUPATYPE_CONTROL_PLANE_IMAGE:-supatype/control-plane:ci-dev}), may take several minutes..."
    docker build --progress=plain \
      --build-arg ENGINE_IMAGE="${SUPATYPE_ENGINE_IMAGE:-supatype/schema-engine:ci-dev}" \
      -t "${SUPATYPE_CONTROL_PLANE_IMAGE:-supatype/control-plane:ci-dev}" \
      -f "$ROOT_DIR/packages/self-host-control/Dockerfile" \
      "$ROOT_DIR"
  fi
  export SUPATYPE_CONTROL_PLANE_IMAGE="${SUPATYPE_CONTROL_PLANE_IMAGE:-supatype/control-plane:ci-dev}"
  node "$SCRIPT_DIR/prepare-docker-env.mjs"
fi

echo "==> Starting supatype dev (provider=${SUPATYPE_PROVIDER}, url=${BASE_URL})"

CLI_BIN="$ROOT_DIR/packages/cli/bin/supatype.js"
if [[ ! -f "$CLI_BIN" ]]; then
  echo "ERROR: CLI not found at $CLI_BIN, run 'pnpm build' first"
  exit 1
fi

node "$CLI_BIN" dev &
SUPATYPE_PID=$!

# ── Step 4: Sync URL + anon key from .env (written by supatype dev / ensure-compose-env) ─

ENV_FILE="$INTEGRATION_DIR/.env"
echo "==> Waiting for supatype dev to write API keys to .env (up to 180s)..."
for wait_i in $(seq 1 180); do
  if [[ -f "$ENV_FILE" ]] && grep -q '^ANON_KEY=.' "$ENV_FILE"; then
    if [[ "$SUPATYPE_PROVIDER" == "docker" ]]; then
      kport="$(grep '^SUPATYPE_KONG_PORT=' "$ENV_FILE" | cut -d= -f2- || true)"
      if [[ -n "$kport" ]]; then
        BASE_URL="http://localhost:${kport}"
        export SUPATYPE_URL="$BASE_URL"
      fi
    fi
    # `|| true`: dev rewrites .env in place (truncate, then write), so the line the check above saw can be
    # absent for an instant, and under pipefail a miss here would end the whole script.
    anon="$(grep '^ANON_KEY=' "$ENV_FILE" | cut -d= -f2- || true)"
    if [[ -z "$anon" ]]; then
      sleep 1
      continue
    fi
    export SUPATYPE_ANON_KEY="$anon"
    service="$(grep '^SERVICE_ROLE_KEY=' "$ENV_FILE" | cut -d= -f2- || true)"
    if [[ -n "$service" ]]; then
      export SUPATYPE_SERVICE_ROLE_KEY="$service"
    fi
    break
  fi
  if (( wait_i % 15 == 0 )); then
    echo "  Still waiting for .env (${wait_i}s)..."
  fi
  sleep 1
done

# ── Step 5: Wait for health ───────────────────────────────────────────────────

MAX_WAIT=300
auth_and_realtime_ready() {
  http_ok "$BASE_URL/auth/v1/health" && http_ok "$BASE_URL/realtime/v1/health"
}

if ! wait_until "$MAX_WAIT" "$BASE_URL (auth + realtime)" auth_and_realtime_ready; then
  echo "  ERROR: Server did not become ready within ${MAX_WAIT}s"
  exit 1
fi

# Auth/realtime can pass before the initial schema push and before the pinned
# realtime image recreate finishes. Wait for the session lock (written only after
# full compose bootstrap) plus REST schema + live health checks.
export SUPATYPE_ANON_KEY="${SUPATYPE_ANON_KEY:-integration-anon-key}"
export SUPATYPE_SERVICE_ROLE_KEY="${SUPATYPE_SERVICE_ROLE_KEY:-}"
SCHEMA_WAIT_KEY="${SUPATYPE_SERVICE_ROLE_KEY:-$SUPATYPE_ANON_KEY}"
SESSION_LOCK="$INTEGRATION_DIR/.supatype/dev-session.json"
# Keeps its own loop rather than using wait_until: it retries `supatype push` on a cadence to
# recover from a flaky initial compose push, which a plain readiness predicate cannot express.
# The deadline is wall clock and every request is bounded, which is the part that matters.
echo "==> Waiting for full stack ready (dev-session + schema post, up to ${MAX_WAIT}s)..."
STACK_READY=0
code="000"          # read by the failure message below, so set before the loop
stack_started=$SECONDS
next_push=30
next_report=15
while (( SECONDS - stack_started < MAX_WAIT )); do
  code="000"
  if [[ -f "$SESSION_LOCK" ]]; then
    code="$(http_status \
      -H "apikey: ${SCHEMA_WAIT_KEY}" \
      -H "Authorization: Bearer ${SCHEMA_WAIT_KEY}" \
      "$BASE_URL/rest/v1/post?select=id&limit=0")"
  fi
  if [[ -f "$SESSION_LOCK" && "$code" == "200" ]] \
    && http_ok "$BASE_URL/auth/v1/health" \
    && http_ok "$BASE_URL/realtime/v1/health"; then
    echo "  Stack ready after $(( SECONDS - stack_started ))s (session + post + auth + realtime)"
    STACK_READY=1
    break
  fi
  elapsed=$(( SECONDS - stack_started ))
  session_state="$([[ -f "$SESSION_LOCK" ]] && echo yes || echo no)"
  if (( elapsed >= next_push )); then
    echo "  Still waiting (${elapsed}s, session=${session_state}, HTTP ${code}), retrying supatype push..."
    node "$CLI_BIN" push || true
    next_push=$(( next_push + 30 ))
    next_report=$(( elapsed + 15 ))
  elif (( elapsed >= next_report )); then
    echo "  Still waiting (${elapsed}s, session=${session_state}, HTTP ${code})..."
    next_report=$(( next_report + 15 ))
  fi
  sleep 1
done

if (( STACK_READY != 1 )); then
  echo "  ERROR: Stack not ready within ${MAX_WAIT}s (session=$([[ -f "$SESSION_LOCK" ]] && echo yes || echo no), last HTTP ${code})"
  exit 1
fi

# ── Step 6: The studio fixture still matches what the engine emits ────────────
#
# packages/studio/tests/fixtures/admin-config.json is a committed copy of this file, because the
# studio parity tests need it and this path is gitignored. A committed copy goes stale silently:
# the engine gains a measure, the fixture does not, and the parity test keeps passing against
# yesterday's output. This is the half that cannot go stale, because it runs against a live push.
echo "==> Studio fixture matches the engine's output"
# Absolute paths from the script's own variables: this runs after `cd "$INTEGRATION_DIR"`, so
# repo-relative paths resolve against tests/integration and the file is not found.
SUPATYPE_LIVE_CONFIG="$INTEGRATION_DIR/.supatype/admin-config.json" \
SUPATYPE_FIXTURE_CONFIG="$ROOT_DIR/packages/studio/tests/fixtures/admin-config.json" \
node -e '
  const { readFileSync } = require("node:fs")
  const live = JSON.parse(readFileSync(process.env.SUPATYPE_LIVE_CONFIG, "utf8"))
  const fixture = JSON.parse(readFileSync(process.env.SUPATYPE_FIXTURE_CONFIG, "utf8"))
  const measures = (config) => {
    const seen = new Set()
    for (const model of config.models) {
      for (const field of model.fields) for (const key of Object.keys(field.validation ?? {})) seen.add(key)
    }
    return [...seen].sort()
  }
  const a = measures(live).join(",")
  const b = measures(fixture).join(",")
  if (a !== b) {
    console.error(`FAIL: the engine now emits [${a}], the studio fixture carries [${b}].`)
    console.error("      Regenerate it: copy tests/integration/.supatype/admin-config.json over")
    console.error("      packages/studio/tests/fixtures/admin-config.json, then run the studio tests.")
    process.exit(1)
  }
  const models = (config) => config.models.map((m) => m.name).sort().join(",")
  if (models(live) !== models(fixture)) {
    console.error("FAIL: the fixture describes a different set of models than this push produced.")
    console.error(`      live: ${models(live)}`)
    console.error(`      fixture: ${models(fixture)}`)
    process.exit(1)
  }
  console.log(`    measures match: [${a}]`)
'
# ── Step 7: Run tests ─────────────────────────────────────────────────────────

echo "==> Running integration tests"
cd "$INTEGRATION_DIR"

pnpm exec node --import tsx/esm --test \
  tests/api.test.ts \
  tests/realtime.test.ts \
  tests/topics.test.ts

echo ""
echo "==> All tests passed."

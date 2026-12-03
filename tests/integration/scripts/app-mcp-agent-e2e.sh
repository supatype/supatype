#!/usr/bin/env bash
# The app MCP, phase 3, driven by real MCP agents against a self-host Compose stack built from this
# checkout (tests/e2e/app-mcp-agent.mjs): OAuth sign in through the MCP SDK, hints, cursor paging,
# the runtime switch, limits, MCP API keys, a function tool, SQL tools, row rules, masks, bulk upsert,
# confirmation by input request and by `confirm`, the output cap and Role<admin>.
#
# The script's last step runs a real Claude Code (`claude -p`) and needs a signed-in CLI and a model
# call, so it is off unless E2E_APP_MCP_CLAUDE=1. This script leaves it off.
#
# Usage:
#   bash tests/integration/scripts/app-mcp-agent-e2e.sh
#
# Beside another run, from another checkout: SUPATYPE_E2E_PROJECT names this run's compose project
# and SUPATYPE_KONG_PORT moves the gateway. See lib/e2e-project.sh.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../../.." && pwd)"
PROJECT_DIR="$ROOT_DIR/tests/e2e/app-mcp-agent"
CLI_BIN="$ROOT_DIR/packages/cli/bin/supatype.js"
KONG_PORT="${SUPATYPE_KONG_PORT:-18479}"
BASE_URL="http://127.0.0.1:${KONG_PORT}"
MAX_WAIT="${APP_MCP_E2E_MAX_WAIT:-240}"

source "$SCRIPT_DIR/lib/compose-reset.sh"
source "$SCRIPT_DIR/lib/e2e-project.sh"
source "$SCRIPT_DIR/lib/env-file.sh"
source "$SCRIPT_DIR/lib/http-wait.sh"

e2e_project_use "$PROJECT_DIR" amcp3
# Exported so compose binds the port this script waits on, whatever an old .env says.
export SUPATYPE_KONG_PORT="$KONG_PORT"

ENV_EXISTED="no"
[[ -f "$PROJECT_DIR/.env" ]] && ENV_EXISTED="yes"

cleanup() {
  echo ""
  echo "==> teardown"
  e2e_project_down
  if [[ "$ENV_EXISTED" == "no" ]]; then rm -f "$PROJECT_DIR/.env"; fi
  # What push generates into the project: types, handler types and the function context. Removed so
  # the next run starts from the fixture alone, as this one did.
  git -C "$ROOT_DIR" clean -fdxq -- tests/e2e/app-mcp-agent >/dev/null 2>&1 || true
  e2e_project_release
}
trap cleanup EXIT INT TERM

if [[ ! -f "$CLI_BIN" ]]; then
  echo "ERROR: CLI not found at $CLI_BIN, run 'pnpm build' first"
  exit 1
fi

cd "$PROJECT_DIR"
node "$SCRIPT_DIR/ensure-compose-env.mjs" "$PROJECT_DIR"

echo "==> Removing anything a previous run left in $E2E_COMPOSE_PROJECT"
remove_compose_project "$E2E_COMPOSE_PROJECT"

echo "==> Bringing the stack up"
node "$CLI_BIN" self-host compose up -d

db_container() {
  docker ps -q --filter "label=com.docker.compose.project=$E2E_COMPOSE_PROJECT" \
    --filter "label=com.docker.compose.service=db" | head -1
}
psql_db() {
  docker exec -i -e PGPASSWORD="$(env_file_value .env POSTGRES_PASSWORD)" "$(db_container)" \
    psql -U "$(env_file_value .env POSTGRES_USER)" -d "$(env_file_value .env POSTGRES_DB)" \
    -X -q -v ON_ERROR_STOP=1 "$@"
}
db_ready() { [[ -n "$(db_container)" ]] && psql_db -tAc "select 1" >/dev/null 2>&1; }
wait_until "$MAX_WAIT" "the database" db_ready || { docker compose -p "$E2E_COMPOSE_PROJECT" ps || true; exit 1; }

# sneaky_write is a function the schema's SQL tool calls, so it exists before the first push
# checks the manifest against pg_proc.
echo "==> Creating the function the SQL tool calls"
psql_db <sql/sneaky.sql

echo "==> Pushing the schema"
node "$CLI_BIN" push --yes

# The worker reads the project's functions and hooks as it starts, and push has just generated the
# handler types they import (functions/_supatype/mcp-tools.ts). Without this restart the first call
# to either fails with "Module not found".
echo "==> Restarting the functions worker onto the pushed project"
docker compose -p "$E2E_COMPOSE_PROJECT" restart functions-worker >/dev/null

gateway_ready() { http_ok "$BASE_URL/auth/v1/health"; }
if ! wait_until "$MAX_WAIT" "$BASE_URL" gateway_ready; then
  docker compose -p "$E2E_COMPOSE_PROJECT" ps || true
  exit 1
fi

echo ""
echo "==> The agent run"
# Claude Code is off unless the caller opts in: it needs credentials this job does not have.
E2E_DB_CONTAINER="$(docker inspect -f '{{.Name}}' "$(db_container)" | sed 's|^/||')" \
  node "$ROOT_DIR/tests/e2e/app-mcp-agent.mjs" "$PROJECT_DIR"

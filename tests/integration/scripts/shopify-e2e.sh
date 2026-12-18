#!/usr/bin/env bash
# Prove the Shopify starter and the integrations/shopify definition work against a live stack.
#
# No Shopify account or store is needed: tests/integration/scripts/shopify-mock.mjs runs as
# mock.myshopify.com on the compose network behind a local test CA, and the stack is started with
# the real integrations/shopify definition and the example's schema. The assertions are in
# tests/integration/scripts/shopify-e2e.mjs.
#
# Usage:
#   bash tests/integration/scripts/shopify-e2e.sh
#
# Beside another run, from another checkout: SUPATYPE_E2E_PROJECT names this run's compose project
# and SUPATYPE_KONG_PORT moves the gateway. See lib/e2e-project.sh.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../../.." && pwd)"
EXAMPLE_DIR="$ROOT_DIR/examples/shopify"
CLI_BIN="$ROOT_DIR/packages/cli/bin/supatype.js"
KONG_PORT="${SUPATYPE_KONG_PORT:-18500}"
BASE_URL="${SHOPIFY_E2E_URL:-http://127.0.0.1:${KONG_PORT}}"
MAX_WAIT="${SHOPIFY_E2E_MAX_WAIT:-300}"
MOCK_IMAGE="${SHOPIFY_MOCK_IMAGE:-node:22-bookworm-slim}"
SHOPIFY_CLIENT_ID="mock-client-id"
SHOPIFY_CLIENT_SECRET="mock-shopify-client-secret-0123456789abcdef"

source "$SCRIPT_DIR/lib/http-wait.sh"
source "$SCRIPT_DIR/lib/env-file.sh"
source "$SCRIPT_DIR/lib/e2e-project.sh"

e2e_project_use "$EXAMPLE_DIR" shopify
export SUPATYPE_KONG_PORT="$KONG_PORT"

MOCK_NAME="$(e2e_scoped shopify-mock)"
CERT_DIR="$EXAMPLE_DIR/.supatype/e2e"
COMPOSE_PATH="$EXAMPLE_DIR/.supatype/self-host/docker-compose.yml"
ENV_EXISTED="no"
[[ -f "$EXAMPLE_DIR/.env" ]] && ENV_EXISTED="yes"
if [[ "$ENV_EXISTED" == "yes" ]]; then cp "$EXAMPLE_DIR/.env" "$EXAMPLE_DIR/.env.e2e-bak"; fi

cleanup() {
  echo ""
  if [[ "${SHOPIFY_E2E_KEEP:-}" == "1" ]]; then
    echo "==> teardown skipped (SHOPIFY_E2E_KEEP=1); stack $E2E_COMPOSE_PROJECT left running at $BASE_URL"
    e2e_project_release
    return
  fi
  echo "==> teardown"
  docker rm -f "$MOCK_NAME" >/dev/null 2>&1 || true
  e2e_project_down
  rm -rf "$CERT_DIR"
  if [[ "$ENV_EXISTED" == "yes" && -f "$EXAMPLE_DIR/.env.e2e-bak" ]]; then
    mv -f "$EXAMPLE_DIR/.env.e2e-bak" "$EXAMPLE_DIR/.env"
  else
    rm -f "$EXAMPLE_DIR/.env"
  fi
  e2e_project_release
}
trap cleanup EXIT INT TERM

if [[ ! -f "$CLI_BIN" ]]; then
  echo "ERROR: CLI not found at $CLI_BIN, run 'pnpm build' first"
  exit 1
fi

fail() { echo "  FAIL $*" >&2; exit 1; }

host_path() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi
}

echo "==> Writing test environment"
node "$SCRIPT_DIR/ensure-compose-env.mjs" "$EXAMPLE_DIR" >/dev/null
env_file_set "$EXAMPLE_DIR/.env" SHOPIFY_CLIENT_ID "$SHOPIFY_CLIENT_ID"
env_file_set "$EXAMPLE_DIR/.env" SHOPIFY_CLIENT_SECRET "$SHOPIFY_CLIENT_SECRET"
env_file_set "$EXAMPLE_DIR/.env" VITE_SHOPIFY_API_KEY "$SHOPIFY_CLIENT_ID"
ANON_KEY="$(env_file_value "$EXAMPLE_DIR/.env" ANON_KEY)"
SERVICE_ROLE_KEY="$(env_file_value "$EXAMPLE_DIR/.env" SERVICE_ROLE_KEY)"
export ANON_KEY SERVICE_ROLE_KEY

echo "==> Building the Shopify admin SPA"
(cd "$EXAMPLE_DIR" && env -u VITE_SUPATYPE_ANON_KEY -u VITE_SUPATYPE_URL VITE_SHOPIFY_API_KEY="$SHOPIFY_CLIENT_ID" npx vite build >/dev/null)
[[ -f "$EXAMPLE_DIR/dist/index.html" ]] || fail "vite build produced no dist/index.html"

echo "==> Generating the mock Shopify certificate"
rm -rf "$CERT_DIR"
mkdir -p "$CERT_DIR"
(
  cd "$CERT_DIR"
  MSYS_NO_PATHCONV=1 openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out mock-ca.crt -days 2 -subj "/CN=Supatype Mock Shopify CA" >/dev/null 2>&1
  MSYS_NO_PATHCONV=1 openssl req -newkey rsa:2048 -nodes -keyout mock.key -out mock.csr -subj "/CN=mock.myshopify.com" >/dev/null 2>&1
  printf 'subjectAltName=DNS:mock.myshopify.com\nextendedKeyUsage=serverAuth\n' > ext.cnf
  MSYS_NO_PATHCONV=1 openssl x509 -req -in mock.csr -CA mock-ca.crt -CAkey ca.key -CAcreateserial -out mock.crt -days 2 -extfile ext.cnf >/dev/null 2>&1
)
[[ -f "$CERT_DIR/mock.crt" ]] || fail "openssl did not generate the mock certificate"

echo "==> Rendering compose with the test CA and private-address allowance"
# First render writes the database encryption key into .env; the second switches it on so the
# integration can store the shop's offline key during the test.
(cd "$EXAMPLE_DIR" && node "$CLI_BIN" self-host compose render >/dev/null)
env_file_set "$EXAMPLE_DIR/.env" DB_ENCRYPTION_ENABLED true
(cd "$EXAMPLE_DIR" && node "$CLI_BIN" self-host compose render >/dev/null)
(cd "$EXAMPLE_DIR" && node "$SCRIPT_DIR/lib/patch-shopify-compose.mjs" ".supatype/self-host/docker-compose.yml" ".supatype/e2e/mock-ca.crt")
grep -q "SUPATYPE_INTEGRATIONS_ALLOW_PRIVATE_ADDRESSES" "$COMPOSE_PATH" || fail "compose patch did not add the integration test environment"

echo "==> Starting the Supatype stack"
docker compose --project-directory "$EXAMPLE_DIR" -f "$COMPOSE_PATH" -p "$E2E_COMPOSE_PROJECT" up -d >/dev/null
ready() { curl -sf --connect-timeout 3 --max-time 5 "$BASE_URL/auth/v1/health" >/dev/null 2>&1; }
if ! wait_until "$MAX_WAIT" "$BASE_URL/auth/v1/health" ready; then
  echo "ERROR: the stack never became ready"
  docker compose --project-directory "$EXAMPLE_DIR" -f "$COMPOSE_PATH" -p "$E2E_COMPOSE_PROJECT" logs --tail 40 server || true
  exit 1
fi

echo "==> Pushing schema, integration definition and secrets"
(cd "$EXAMPLE_DIR" && node "$CLI_BIN" push --yes >/dev/null)

# push may re-render the compose file; put the mock Shopify server environment back and apply it.
(cd "$EXAMPLE_DIR" && node "$SCRIPT_DIR/lib/patch-shopify-compose.mjs" ".supatype/self-host/docker-compose.yml" ".supatype/e2e/mock-ca.crt")
grep -q "SUPATYPE_INTEGRATIONS_ALLOW_PRIVATE_ADDRESSES" "$COMPOSE_PATH" || fail "compose patch did not add the integration test environment"
docker compose --project-directory "$EXAMPLE_DIR" -f "$COMPOSE_PATH" -p "$E2E_COMPOSE_PROJECT" up -d server >/dev/null
if ! wait_until 120 "$BASE_URL/auth/v1/health" ready; then
  echo "ERROR: the server did not come back after the test environment was applied"
  exit 1
fi
SERVER_CONTAINER="$(docker ps -q --filter "label=com.docker.compose.project=$E2E_COMPOSE_PROJECT" --filter "label=com.docker.compose.service=server" | head -1)"
docker inspect "$SERVER_CONTAINER" --format '{{range .Config.Env}}{{println .}}{{end}}' | grep -q "^SUPATYPE_INTEGRATIONS_ALLOW_PRIVATE_ADDRESSES=" ||
  fail "the server container did not receive the integration test environment"

echo "==> Starting the mock Shopify server"
[[ -n "$SERVER_CONTAINER" ]] || fail "could not find the stack's server container"
NETWORK="$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$SERVER_CONTAINER" | awk '{print $1}')"
[[ -n "$NETWORK" ]] || fail "could not find the stack network"
docker rm -f "$MOCK_NAME" >/dev/null 2>&1 || true
MSYS_NO_PATHCONV=1 docker run -d --name "$MOCK_NAME" \
  --network "$NETWORK" --network-alias mock.myshopify.com \
  -p "127.0.0.1::8080" \
  -e MOCK_CLIENT_ID="$SHOPIFY_CLIENT_ID" \
  -e MOCK_CLIENT_SECRET="$SHOPIFY_CLIENT_SECRET" \
  -e MOCK_CERT_DIR=/certs \
  -v "$(host_path "$CERT_DIR"):/certs:ro" \
  -v "$(host_path "$SCRIPT_DIR/shopify-mock.mjs"):/mock/mock.mjs:ro" \
  "$MOCK_IMAGE" node /mock/mock.mjs >/dev/null
CONTROL_ADDR="$(docker port "$MOCK_NAME" 8080/tcp | head -1)"
CONTROL_PORT="${CONTROL_ADDR##*:}"
[[ -n "$CONTROL_PORT" ]] || fail "could not read the mock control port"
CONTROL_URL="http://127.0.0.1:${CONTROL_PORT}"
mock_ready() { curl -sf --connect-timeout 3 --max-time 5 "$CONTROL_URL/health" >/dev/null 2>&1; }
if ! wait_until 60 "the mock Shopify server" mock_ready; then
  docker logs "$MOCK_NAME" 2>&1 | tail -20 || true
  fail "mock Shopify never answered"
fi

echo "==> Running the starter assertions"
BASE_URL="$BASE_URL" ANON_KEY="$ANON_KEY" SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" \
  SHOPIFY_CLIENT_ID="$SHOPIFY_CLIENT_ID" SHOPIFY_CLIENT_SECRET="$SHOPIFY_CLIENT_SECRET" \
  MOCK_CONTROL_URL="$CONTROL_URL" \
  node "$SCRIPT_DIR/shopify-e2e.mjs"

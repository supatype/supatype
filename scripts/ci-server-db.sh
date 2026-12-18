#!/usr/bin/env bash
# Starts the database @supatype/server's suites run against: the Postgres image the release pins and
# the PostgREST version the CLI runs, on one network, PostgREST logging in as `authenticator`.
# Ports 54391 (Postgres) and 54392 (PostgREST). The suites apply their own schema to `postgres`.
#
# The drafts suite needs the publishing functions a push creates, so the drafts fixture project is
# pushed into a database of its own, `server_drafts`, which the suites' schema never touches. That
# push runs this checkout's CLI, so build @supatype/cli first.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
postgres_image="$(node -e 'const i = require(process.argv[1]).postgres; console.log(`${i.image}:${i.tag}`)' "$repo/release/images.json")"
postgrest_version="$(sed -n 's/^export const POSTGREST_VERSION = "\(.*\)"$/\1/p' "$repo/packages/cli/src/postgrest-release.ts")"
if [ -z "$postgrest_version" ]; then
  echo "::error::packages/cli/src/postgrest-release.ts names no POSTGREST_VERSION"
  exit 1
fi

docker network create st-server-db >/dev/null
docker run -d --name st-server-pg --network st-server-db -p 127.0.0.1:54391:5432 \
  -e POSTGRES_PASSWORD=postgres "$postgres_image" >/dev/null

for _ in $(seq 1 60); do
  if docker exec -e PGPASSWORD=postgres st-server-pg psql -h 127.0.0.1 -U supatype_admin -d postgres -tAc 'select 1' >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
docker exec -e PGPASSWORD=postgres st-server-pg psql -h 127.0.0.1 -U supatype_admin -d postgres \
  -v ON_ERROR_STOP=1 -c "ALTER ROLE authenticator PASSWORD 'authpw'" -c "CREATE DATABASE server_drafts"
(cd "$repo/packages/server/tests/drafts-project" &&
  node "$repo/packages/cli/bin/supatype.js" push --direct --yes \
    --connection "postgres://supatype_admin:postgres@127.0.0.1:54391/server_drafts")

docker run -d --name st-server-rest --network st-server-db -p 127.0.0.1:54392:3000 \
  -e PGRST_DB_URI="postgres://authenticator:authpw@st-server-pg:5432/postgres" \
  -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET="server-client-tests-secret-0123456789abcdef" \
  "postgrest/postgrest:v${postgrest_version}" >/dev/null

for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:54392/ >/dev/null 2>&1; then exit 0; fi
  sleep 1
done
docker logs st-server-rest
echo "::error::PostgREST did not answer on 54392"
exit 1

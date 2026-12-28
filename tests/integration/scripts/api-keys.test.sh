#!/usr/bin/env bash
# The integration run takes both API keys from .env while `supatype dev` is rewriting it in place.
# It read the anon key and the service-role key separately, so a rewrite between the two reads left
# the run without a service-role key: every insert then went in as anon and was refused.
#
# Usage:
#   bash tests/integration/scripts/api-keys.test.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/lib/api-keys.sh"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAILED=0

check() {
  if [[ "$2" == "$3" ]]; then echo "  ok    $1"; else echo "  FAIL  $1: expected '$3', got '$2'"; FAILED=1; fi
}

# load <contents> - "<status> <anon> <service>" after loading a .env holding <contents>.
load() {
  printf '%b' "$1" >"$WORK/.env"
  (
    unset SUPATYPE_ANON_KEY SUPATYPE_SERVICE_ROLE_KEY
    status=0
    load_api_keys "$WORK/.env" || status=$?
    echo "$status ${SUPATYPE_ANON_KEY:-none} ${SUPATYPE_SERVICE_ROLE_KEY:-none}"
  )
}

check "takes both keys" "$(load 'ANON_KEY=a.b.c\nSERVICE_ROLE_KEY=d.e.f\n')" "0 a.b.c d.e.f"
check "keeps a value holding =" "$(load 'ANON_KEY=a=\nSERVICE_ROLE_KEY=d=\n')" "0 a= d="
check "reads a file with CRLF endings" "$(load 'ANON_KEY=a\r\nSERVICE_ROLE_KEY=d\r\n')" "0 a d"
check "takes neither without the service key" "$(load 'ANON_KEY=a.b.c\n')" "1 none none"
check "takes neither without the anon key" "$(load 'SERVICE_ROLE_KEY=d.e.f\n')" "1 none none"
check "takes neither from an emptied file" "$(load '')" "1 none none"
rm -f "$WORK/.env"
status=0
load_api_keys "$WORK/.env" || status=$?
check "waits for a file that is not there yet" "$status" "1"

exit "$FAILED"

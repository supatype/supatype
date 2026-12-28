#!/usr/bin/env bash
# Tests for scripts/cdn-release.sh, with no network and no bucket: `aws` is a stub on PATH.
#
# Usage: bash scripts/cdn-release.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

passed=0
failed=0

mkdir -p "$WORK/bin"
cat >"$WORK/bin/aws" <<'STUB'
#!/usr/bin/env bash
# `s3 ls` exits $STUB_LS_STATUS and says $STUB_LS_ERROR; `s3 cp` records the file it was given.
case "$1 $2" in
  "s3 ls") [[ -z "${STUB_LS_ERROR:-}" ]] || echo "$STUB_LS_ERROR" >&2; exit "${STUB_LS_STATUS:-0}" ;;
  "s3 cp") { echo "$4"; cat "$3"; } >>"$STUB_UPLOADS" ;;
esac
STUB
chmod +x "$WORK/bin/aws"

export PATH="$WORK/bin:$PATH" STUB_UPLOADS="$WORK/uploads"
export CDN_ENDPOINT="https://bucket.example/" CDN_BUCKET="releases"

# A repository root of its own, whose origin has the tags that decide what is newest.
ROOT="$WORK/root"
git init -q "$WORK/origin"
git -C "$WORK/origin" -c user.name=t -c user.email=t@t commit -q --allow-empty -m one
for tag in v1.1.0 v1.2.0 v1.3.0-rc.1; do git -C "$WORK/origin" tag "$tag"; done
git init -q "$ROOT"
git -C "$ROOT" remote add origin "$WORK/origin"
mkdir -p "$ROOT/scripts"
cp "$HERE/cdn-release.sh" "$HERE/release-state.mjs" "$HERE/check-cli-release.mjs" "$ROOT/scripts/"

cdn() { bash "$ROOT/scripts/cdn-release.sh" "$@"; }

# check <name> <expected exit> <expected text> <command...>
check() {
  local name="$1" want_status="$2" want="$3" out status=0
  shift 3
  : >"$STUB_UPLOADS"
  out="$("$@" 2>&1)" || status=$?
  if [[ $status == "$want_status" && "$out" == *"$want"* ]]; then
    printf 'ok   %s\n' "$name"; passed=$((passed + 1))
  else
    printf 'FAIL %s: exit %s, printed: %s\n' "$name" "$status" "$out"; failed=$((failed + 1))
  fi
}

check "published: an object that is there" 0 true cdn published cli/v1.0.0/checksums.sha256.minisig
check "published: an object that is not" 0 false env STUB_LS_STATUS=1 bash "$ROOT/scripts/cdn-release.sh" published x
check "published: a refused lookup fails" 1 "cannot tell" \
  env STUB_LS_STATUS=255 STUB_LS_ERROR="An error occurred (403)" bash "$ROOT/scripts/cdn-release.sh" published x
check "published: an unreachable bucket that exits 1 fails" 1 "cannot tell" \
  env STUB_LS_STATUS=1 STUB_LS_ERROR="Could not connect" bash "$ROOT/scripts/cdn-release.sh" published x

check "latest: the newest stable release moves it" 0 moved=true cdn latest storage 1.2.0
check "latest: and uploads that version" 0 '"version":"1.2.0"' \
  bash -c 'bash "$1" latest storage 1.2.0 >/dev/null 2>&1; cat "$STUB_UPLOADS"' _ "$ROOT/scripts/cdn-release.sh"
check "latest: an older release leaves it" 0 moved=false cdn latest cli 1.1.0
check "latest: an older release uploads nothing" 0 "uploads=0" \
  bash -c 'bash "$1" latest cli 1.1.0 >/dev/null 2>&1; echo "uploads=$(wc -c <"$STUB_UPLOADS" | tr -d " ")"' _ "$ROOT/scripts/cdn-release.sh"
check "latest: a prerelease never moves it" 0 moved=false cdn latest cli 1.3.0-rc.1
# Last: it breaks the origin. A tag list that cannot be read must not be taken to mean "newest".
git -C "$ROOT" remote set-url origin "$WORK/nowhere"
check "latest: an unreadable tag list fails" 1 "release-state" cdn latest cli 1.3.0

printf '\n%d passed, %d failed\n' "$passed" "$failed"
[[ $failed == 0 ]]

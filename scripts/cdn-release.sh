#!/usr/bin/env bash
# The bucket behind releases.supatype.com, as the release workflows use it.
#
# Usage:
#   bash scripts/cdn-release.sh published <key>                 print true or false
#   bash scripts/cdn-release.sh latest <component> <version>    move <component>/latest.json, or not
#
# `published` asks the bucket before an immutable prefix is written. Only a clear "no such object"
# prints false: a failed lookup exits 1, because reading it as "not published" would rewrite files
# that clients may already hold.
#
# `latest` is the only writer of cli/, realtime/ and storage/latest.json. It moves the pointer only
# for the newest stable release, so rerunning an old tag cannot move it back. It prints
# moved=true or moved=false.
#
# Environment: CDN_ENDPOINT, CDN_BUCKET and the AWS_* credentials.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

die() { printf 'cdn-release: %s\n' "$*" >&2; exit 1; }

# Hetzner needs path addressing and s3v4.
configure() {
  : "${CDN_ENDPOINT:?}" "${CDN_BUCKET:?}"
  ENDPOINT="${CDN_ENDPOINT%/}"
  [[ "$ENDPOINT" != *"/$CDN_BUCKET"* ]] || die "CDN_ENDPOINT must be the regional host only, not include the bucket"
  aws configure set default.s3.addressing_style path >/dev/null
  aws configure set default.s3.signature_version s3v4 >/dev/null
}

# `aws s3 ls` of a missing key exits 1 and says nothing. A refused or unreachable bucket says why.
published() {
  local key="$1" errors status=0
  errors="$(aws s3 ls "s3://$CDN_BUCKET/$key" --endpoint-url "$ENDPOINT" 2>&1 >/dev/null)" || status=$?
  if [[ $status == 0 ]]; then echo true
  elif [[ $status == 1 && -z "$errors" ]]; then echo false
  else die "cannot tell whether $key is published (aws exit $status): $errors"
  fi
}

move_latest() {
  local component="$1" version="$2" answer file
  # Asked here, at the write: a newer release may have been tagged since the run began.
  answer="$(node "$ROOT/scripts/release-state.mjs" latest "$version")"
  if [[ "$answer" != move_latest=true ]]; then
    printf 'cdn-release: %s/latest.json stays: %s is not the newest stable release\n' "$component" "$version" >&2
    echo "moved=false"
    return 0
  fi
  file="$(mktemp)"
  node "$ROOT/scripts/release-state.mjs" latest-json "$component" "$version" >"$file"
  aws s3 cp "$file" "s3://$CDN_BUCKET/$component/latest.json" --endpoint-url "$ENDPOINT" \
    --content-type application/json --cache-control "no-cache, no-store, must-revalidate" --no-progress >&2
  rm -f "$file"
  echo "moved=true"
}

case "${1:-}" in
  published) configure; published "${2:?usage: cdn-release.sh published <key>}" ;;
  latest) configure; move_latest "${2:?usage: cdn-release.sh latest <component> <version>}" "${3:?version}" ;;
  *) sed -n '2,20p' "$0" >&2; exit 2 ;;
esac

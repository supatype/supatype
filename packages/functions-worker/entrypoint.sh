#!/bin/sh
# Starts the worker. FUNCTIONS_HEAP_MB, when set, caps the V8 old-space heap of the one Deno
# process that serves every function of the project (--max-old-space-size, in megabytes). Unset or
# empty: no flag, so a self-hosted worker is unchanged. Anything but a positive whole number stops
# the container at start, where it is seen, rather than running with a cap nobody asked for.
#
# Deno refuses an npm package published less than a day ago. A function pinned to a release of ours
# made today would then fail to load until tomorrow, so the worker waits 180 minutes instead: still
# long enough for a bad package to be pulled, short enough that a release is usable the same day.
set -eu

dependency_age="--minimum-dependency-age=180"

# Function code reads what it likes, but for secrets. SUPATYPE_PROJECT_DIR, when set, is a project
# mounted whole (the self-host stack mounts it at /project): its env files hold every secret of the
# stack and .supatype/ the CLI's credentials, which read-denials.ts lists. Not listing them stops
# the container, rather than starting a worker that can read them.
read_denied=""
if [ -n "${SUPATYPE_PROJECT_DIR:-}" ]; then
  read_denied="$(deno run --allow-read --allow-env read-denials.ts)"
fi
read_denied="${read_denied:+--deny-read=$read_denied}"

heap="${FUNCTIONS_HEAP_MB:-}"
if [ -n "$heap" ]; then
  case "$heap" in
    *[!0-9]* | 0*)
      echo "FUNCTIONS_HEAP_MB must be a positive whole number of megabytes, got \"$heap\"" >&2
      exit 64
      ;;
  esac
  exec deno run --v8-flags="--max-old-space-size=$heap" "$dependency_age" --allow-net --allow-env --allow-read ${read_denied:+"$read_denied"} main.ts
fi
exec deno run "$dependency_age" --allow-net --allow-env --allow-read ${read_denied:+"$read_denied"} main.ts

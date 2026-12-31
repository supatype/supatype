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

# /dev/fd leads into /proc, so a path through it and back up gets around the denial below
# (read-denials.ts). Only in the image: elsewhere this would be the machine's own.
if [ "${SUPATYPE_WORKER_IMAGE:-}" = 1 ]; then
  rm -f /dev/fd
fi

# Function code reads what it likes, but for secrets, which read-denials.ts lists. Always /proc, which
# shows the environment this process was started with, worker secret included. SUPATYPE_PROJECT_DIR,
# when set, is a project mounted whole (the self-host stack mounts it at /project): its env files hold
# every secret of the stack and .supatype/ the CLI's credentials. Not listing them stops the
# container, rather than starting a worker that can read them.
read_denied="$(deno run --allow-read --allow-env read-denials.ts)"
read_denied="${read_denied:+--deny-read=$read_denied}"

# Per-function env files and the service-role key file are denied to the worker process (above), so
# read them here, before it starts, and hand their values over in one startup value the worker
# deletes before importing any handler.
env_snapshot="$(deno run --allow-read --allow-env snapshot-env.ts)"
export SUPATYPE_FUNCTION_ENV_SNAPSHOT="$env_snapshot"
routes_snapshot="$(deno run --allow-read --allow-env snapshot-env.ts routes)"
export SUPATYPE_FUNCTION_ROUTES="$routes_snapshot"

# With an isolate per function, the proxy and certificate settings are the ones this container was
# started with, for every function (network-env.ts). Functions in one process are given no flag.
network_names="$(deno run --allow-env network-env.ts)"
if [ -n "$network_names" ]; then
  network_values="$(deno run --allow-env network-env.ts values)"
  export SUPATYPE_NETWORK_ENV="$network_values"
fi
network_ignored="${network_names:+--ignore-env=$network_names}"

heap="${FUNCTIONS_HEAP_MB:-}"
if [ -n "$heap" ]; then
  case "$heap" in
    *[!0-9]* | 0*)
      echo "FUNCTIONS_HEAP_MB must be a positive whole number of megabytes, got \"$heap\"" >&2
      exit 64
      ;;
  esac
  exec deno run --v8-flags="--max-old-space-size=$heap" "$dependency_age" --allow-net --allow-env ${network_ignored:+"$network_ignored"} --allow-read ${read_denied:+"$read_denied"} main.ts
fi
exec deno run "$dependency_age" --allow-net --allow-env ${network_ignored:+"$network_ignored"} --allow-read ${read_denied:+"$read_denied"} main.ts

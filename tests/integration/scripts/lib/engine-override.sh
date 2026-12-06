#!/usr/bin/env bash
#
# Point a project at a local engine binary. Source it:
#
#   source "$(dirname "${BASH_SOURCE[0]}")/lib/engine-override.sh"
#   set_engine_override "$PROJECT_DIR/supatype.config.ts" "$ENGINE_BIN"
#
# The masking and positioning suites and the auto parts check each carried their own copy of the
# edit. It writes `overrides.engine` into the project's config, so `supatype dev` runs that binary
# in place of the one it would download.

# set_engine_override <config-file> <binary> - fails, writing nothing, when the config has no
# `defineConfig({` to put the override after. Backslashes in the path become forward slashes.
set_engine_override() {
  ENGINE_BIN="$2" node -e '
    const fs = require("fs"); const path = process.argv[1]
    const bin = process.env.ENGINE_BIN.replace(/\\/g, "/")
    const before = fs.readFileSync(path, "utf8")
    const after = before.replace("defineConfig({", `defineConfig({\n  overrides: { engine: ${JSON.stringify(bin)} },`)
    if (after === before) { console.error("could not set overrides.engine"); process.exit(1) }
    fs.writeFileSync(path, after)' "$1"
}

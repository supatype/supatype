/**
 * `build.publicEnv` in supatype.config.ts: the public, non-secret values a static site reads, each
 * one string for every environment or a map of environment name to string. What a value may be is
 * decided in `@supatype/types` (public-env.ts); this checks the config's shape and applies it, so a
 * bad value stops at `supatype push` and never reaches a deployment.
 */

import { existsSync } from "node:fs"
import { join } from "node:path"
import { publicEnvFor } from "@supatype/types"
import { readJsonObjectFile } from "./json-file.js"
import { patchRouteManifest } from "./route-manifest.js"
import type { SupatypeProjectConfig } from "./project-config.js"

export { validateBuildPublicEnv } from "@supatype/schema-extract/build-public-env-validate"

/** The environment a local stack, and `supatype dev`, serves the values of. */
export const LOCAL_ENVIRONMENT = "local"

/** Said when the manifest's public values were rewritten. */
export const PUBLIC_ENV_WRITTEN = "Public values written to .supatype/manifest.json"

/**
 * Write the values `build.publicEnv` gives a local stack into `.supatype/manifest.json`, where the
 * server reads `public_env` and serves it at `/supatype-env.js`. An empty set takes the key out, so
 * a value removed from the config goes from the site.
 *
 * Only a manifest that is already there is updated, and one that cannot be read is left for the
 * server to report: the compose path owns creating it, and a manifest carrying only this says
 * nothing of functions (see syncManifestHooks). Returns true when the file was rewritten.
 */
export function syncManifestPublicEnv(cwd: string, config: SupatypeProjectConfig): boolean {
  const manifestPath = join(cwd, ".supatype", "manifest.json")
  if (!existsSync(manifestPath)) return false
  const current = readJsonObjectFile(manifestPath)
  if (current === undefined) return false
  const values = publicEnvFor(config.build?.publicEnv, LOCAL_ENVIRONMENT)
  const next = Object.keys(values).length > 0 ? values : undefined
  if (JSON.stringify(next) === JSON.stringify(current["public_env"])) return false
  patchRouteManifest(manifestPath, { public_env: next }, { keepMalformed: true })
  return true
}

/**
 * The version of `@supatype/types` a project has installed, which a push to Cloud records so Cloud's
 * compile reads the schema with the same primitives (Phase 15.8, decision N1).
 */
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { isJsonObject } from "@supatype/shared"

/** The installed version found by looking in `node_modules` from `startDir` up to the filesystem root. */
export function installedTypesVersion(startDir: string): string | undefined {
  let dir = resolve(startDir)
  for (;;) {
    const found = versionIn(join(dir, "node_modules", "@supatype", "types", "package.json"))
    if (found !== undefined) return found
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

function versionIn(packageJson: string): string | undefined {
  if (!existsSync(packageJson)) return undefined
  try {
    const parsed: unknown = JSON.parse(readFileSync(packageJson, "utf8"))
    const version = isJsonObject(parsed) ? parsed["version"] : undefined
    return typeof version === "string" && version !== "" ? version : undefined
  } catch {
    return undefined
  }
}

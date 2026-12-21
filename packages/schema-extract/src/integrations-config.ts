/**
 * `integrations` in `supatype.config.ts`: where the project keeps its integration definitions. Only
 * the folder is configurable; each definition is a directory under it with an `index.ts`.
 */
import { isJsonObject } from "@supatype/shared"

export interface IntegrationsConfig {
  /** The folder the definitions live in, relative to the project. Defaults to `./integrations`. */
  path?: string
}

/** The shape checks for `integrations`, refused when the config is read. */
export function validateIntegrationsConfig(cfg: Readonly<Record<string, unknown>>, filename: string): void {
  const integrations = cfg["integrations"]
  if (integrations === undefined) return
  if (!isJsonObject(integrations)) throw new Error(`${filename}: integrations must be an object, as in { path: "./integrations" }`)
  for (const key of Object.keys(integrations)) {
    if (key !== "path") throw new Error(`${filename}: integrations.${key} is not a setting (path)`)
  }
  const path = integrations["path"]
  if (path !== undefined && (typeof path !== "string" || path.trim() === "")) {
    throw new Error(`${filename}: integrations.path must be a folder path, got ${JSON.stringify(path)}`)
  }
}

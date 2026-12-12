/**
 * Lift each model's `cache` declaration into the shape the route manifest carries.
 *
 * Keyed by **table**, like `hooks` and `validators`, because that is what a REST path carries; the
 * model name never reaches the wire.
 *
 * ## Why the manifest and not the AST
 *
 * `supatype push` writes the declaration into `annotations.platform.cache` too, and the server does
 * not read it there. The schema engine writes `_supatype.schema_state.ast_snapshot` as
 * `serde_json::to_value(&ast)` (its own parsed struct, re-serialised), and its
 * `PlatformModelAnnotations` knows only `access` and `searchFields`. An unknown key is not an error
 * to serde; it is silently dropped. So a declaration left to ride the AST would vanish between here
 * and the server with nothing anywhere reporting it.
 *
 * `hooks` has always taken this route for the same reason. Plan §13.1 said otherwise and said to
 * verify before relying on it; this is the verified path.
 */
import { keptName, type CacheMap, type ManifestCacheEntry } from "@supatype/shared"
import { astModels, objectAt } from "./ast-read.js"

/** One table's cache declaration, as the manifest carries it (@supatype/shared). */
export type { ManifestCacheEntry } from "@supatype/shared"

/**
 * Every model's cache declaration, keyed by table name.
 *
 * A model that declared nothing is absent rather than present-and-empty. The distinction is
 * load-bearing: the declaration is a ceiling, so "no entry" means *nothing may cache this table*,
 * and an empty entry would read as "declared, permitting nothing": the same outcome by a route
 * that looks like a bug.
 */
export function manifestCache(ast: unknown): CacheMap {
  const out: CacheMap = {}
  // Each step is checked, so a malformed model is skipped rather than throwing a TypeError out of
  // `supatype push`.
  for (const model of astModels(ast)) {
    const table = objectAt(model, "annotations", "db")?.["tableName"]
    const cache = objectAt(model, "annotations", "platform", "cache")
    if (typeof table !== "string" || table.length === 0) continue
    if (cache === undefined) continue

    const entry: ManifestCacheEntry = {}
    // Copied key by key rather than spread, so a field added to the AST shape has to be added here
    // deliberately. The manifest is a wire format read by another process; silently widening it is
    // how the two ends stop agreeing about what a field means.
    const { enabled, rows, maxTtl } = cache
    if (typeof enabled === "boolean") entry.enabled = enabled
    if (typeof cache["public"] === "boolean") entry.public = cache["public"]
    if (typeof rows === "boolean") entry.rows = rows
    if (typeof maxTtl === "number" && Number.isFinite(maxTtl) && maxTtl >= 0) entry.maxTtl = maxTtl

    // Keyed as Postgres keeps the name, since the server allows a table by the name it has.
    if (Object.keys(entry).length > 0) out[keptName(table)] = entry
  }
  return out
}

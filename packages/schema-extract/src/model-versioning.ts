/**
 * Which models keep drafts and version history, read from the extracted schema.
 *
 * The answer shapes things decided before any database exists: whether `PGRST_DB_SCHEMA` names the
 * generated `draft` schema, and whether the push refuses a model that also masks a column. So it is
 * read from the AST rather than asked of Postgres, the same way
 * field-masking-tier in the CLI decides the masking tier offline.
 *
 * Shaped loosely on purpose: the CLI's AST carries `options` as an opaque record, and nothing here
 * needs more than "is `versions` present, and what did it ask for".
 */

import { DEFAULT_VERSIONS_KEPT, keepsDrafts, resolveVersionsOptions, type VersionsOptions } from "@supatype/shared"
import { astModels, isNonEmptyObject, objectAt } from "./ast-read.js"

export { DEFAULT_VERSIONS_KEPT, keepsDrafts, resolveVersionsOptions, type VersionsOptions }

/** One versioned model, as the callers of this module need it. */
export type VersionedModel = {
  /** The model's declared name, for an error message that names what the author wrote. */
  name: string
  /** Its table, which is what `<table>_versions` and `draft.<table>` are named after. */
  tableName: string
  options: VersionsOptions
}

/** Every model in the schema that declares `versions`, in declaration order. */
export function versionedModels(ast: unknown): VersionedModel[] {
  const out: VersionedModel[] = []
  for (const model of astModels(ast)) {
    const options = resolveVersionsOptions(objectAt(model, "options")?.["versions"])
    if (options === undefined) continue
    const name = typeof model["name"] === "string" ? model["name"] : ""
    const tableName = objectAt(model, "annotations", "db")?.["tableName"]
    out.push({
      name,
      tableName: typeof tableName === "string" ? tableName : name,
      options,
    })
  }
  return out
}

/** Whether anything in the schema is versioned, which is what exposes the `draft` schema. */
export function schemaHasVersionedModels(ast: unknown): boolean {
  return versionedModels(ast).length > 0
}

/**
 * Models declaring both `versions` and per-column rules, which cannot both be enforced.
 *
 * A version snapshot is opaque `jsonb`. `supatype_mask` is driven by security labels on a specific
 * table's column and rewrites references to *that* column, and the view tier puts the masking
 * expression in a view over the real columns: neither can see inside a snapshot. So a masked value
 * sits in plain sight in the versions table for anyone able to read it, and the push refuses rather
 * than applying a schema whose restrictions have a hole in them.
 *
 * Per model, and that matters: under the view tier the managed schema comes off the exposed list but
 * the API roles keep their privileges on the base tables, so a `security_invoker` view in an exposed
 * schema (which is exactly what `draft.<table>` is) reaches past the `api` layer. A project may
 * hold a masked model and a versioned model at once; one model may not be both.
 */
export function modelsWithVersionsAndFieldRules(ast: unknown): string[] {
  const out: string[] = []
  for (const model of astModels(ast)) {
    if (resolveVersionsOptions(objectAt(model, "options")?.["versions"]) === undefined) continue
    if (!isNonEmptyObject(objectAt(model, "annotations", "platform", "access")?.["fields"])) continue
    out.push(typeof model["name"] === "string" ? model["name"] : "(unnamed model)")
  }
  return out
}

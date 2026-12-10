import type { FieldConfig } from "../config.js"
import {
  getLocalizedEditValue,
  getLocalizedFallbackPlaceholder,
} from "./localized-field.js"

export interface SplitEditFieldsContext {
  /** Every field of the key: each is fixed once the record exists, and each is typed or filled together. */
  keyColumns: readonly string[]
  isCreate: boolean
  /** The key is typed by the caller (see {@link keyIsEntered}), so a create form asks for it. */
  keyEntered?: boolean
  timestamps?: boolean
}

/**
 * Whether the caller types this model's (or global's) key, because the database does not fill it.
 * The one place that reads the engine's flag: an older config without it means the key is not
 * entered, which is the behaviour from before the flag.
 */
export function keyIsEntered(config: { primaryKeyTyped?: boolean }): boolean {
  return config.primaryKeyTyped === true
}

export function isMetadataField(field: FieldConfig, ctx: SplitEditFieldsContext): boolean {
  if (field.hidden) return false
  if (field.readOnly) return true
  if (!ctx.isCreate && ctx.keyColumns.includes(field.name)) return true
  if (field.options?.["studioTimestampDefault"] === "now") return true
  if (
    ctx.timestamps &&
    (field.name === "created_at" || field.name === "updated_at") &&
    (field.readOnly || field.options?.["studioTimestampDefault"] === "now")
  ) {
    return true
  }
  return false
}

function sortFields(fields: FieldConfig[]): FieldConfig[] {
  return [...fields].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

export function splitEditFields(
  fields: FieldConfig[],
  ctx: SplitEditFieldsContext,
): { mainFields: FieldConfig[]; metaFields: FieldConfig[] } {
  const visible = sortFields(
    fields.filter((f) => {
      if (f.hidden) return false
      // A key the database fills is left off a create form. A typed key has to be entered.
      if (ctx.isCreate && ctx.keyColumns.includes(f.name) && ctx.keyEntered !== true) return false
      return true
    }),
  )

  const mainFields = visible.filter((f) => !isMetadataField(f, ctx))
  const metaFields = visible
    .filter((f) => isMetadataField(f, ctx))
    .filter((f) => {
      if (ctx.isCreate && (f.name === "created_at" || f.name === "updated_at")) return false
      return true
    })

  return { mainFields, metaFields }
}

export function getLocalizedFieldValue(
  values: Record<string, unknown>,
  field: FieldConfig,
  currentLocale: string,
  _defaultLocale: string,
): unknown {
  return getLocalizedEditValue(values[field.name], field.localized, currentLocale)
}

export function getLocalizedFieldPlaceholder(
  values: Record<string, unknown>,
  field: FieldConfig,
  currentLocale: string,
  defaultLocale: string,
): string | undefined {
  return getLocalizedFallbackPlaceholder(
    values[field.name],
    field.localized,
    currentLocale,
    defaultLocale,
  )
}

/**
 * `fields` as a caller who may not write content (a viewer) gets them: every input read only.
 * Applied after `splitEditFields`, so a reader's form keeps the writer's layout rather than moving
 * every read-only field into the sidebar.
 */
export function readOnlyUnless(canWrite: boolean, fields: FieldConfig[]): FieldConfig[] {
  return canWrite ? fields : fields.map((f) => ({ ...f, readOnly: true }))
}

import type { ExtractedSchemaAstV2 } from "@supatype/schema-extract/schema-ast-v2"
import type { SupatypeProjectConfig } from "./project-config.js"

/**
 * Preview addresses that can never resolve, named before a push writes them.
 *
 * A preview address may be a path when this deployment serves the project's app: `app.mode` of
 * `static` or `proxy` puts the app at `/` on the same origin as the API, and Studio resolves the
 * path against the origin it is loaded from. That is the point of allowing a path at all, because
 * the origin is a deployment fact and repeating it in config only lets it go stale.
 *
 * With `app.mode: "none"` nothing is served at `/`. A path then resolves against an origin that
 * answers 404, so the share control hands somebody a link that looks right and opens nothing. The
 * failure surfaces to whoever was sent the link rather than to whoever configured it, which is the
 * worst place for it to land, so it is refused here instead.
 *
 * Returns the models at fault, so a caller can name all of them in one message rather than making
 * an operator fix them one push at a time.
 */
export function modelsWithUnresolvablePreview(config: SupatypeProjectConfig): string[] {
  if (config.app.mode !== "none") return []

  const livePreview = config.admin?.livePreview
  if (livePreview === undefined) return []

  return Object.entries(livePreview)
    .filter(([, entry]) => {
      const address =
        entry.urlPattern !== undefined && entry.urlPattern !== "" ? entry.urlPattern : entry.url
      // Nothing stated at all is not this check's business: Studio asks for the setting, and a
      // project that has not configured previews for a model is not misconfigured.
      if (address === undefined || address === "") return false
      return !namesAnOrigin(address)
    })
    .map(([model]) => model)
    .sort()
}

/** True when the address carries its own origin and needs nothing added to it. */
function namesAnOrigin(address: string): boolean {
  // Protocol-relative counts: `//example.com/x` already names a host.
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(address) || address.startsWith("//")
}

/** The refusal headline. The two ways out are hints, in the caller, as every other refusal does. */
export function unresolvablePreviewMessage(models: string[]): string {
  const plural = models.length > 1
  return (
    `admin.livePreview gives a path for ${models.join(", ")}, but app.mode is "none", ` +
    `so this deployment serves nothing at / for ${plural ? "those paths" : "that path"} ` +
    `to resolve against.`
  )
}

/** What a preview check needs of the extracted schema: the models, and whether it has languages. */
export type PreviewSchema = Pick<ExtractedSchemaAstV2, "models" | "locales">

/**
 * Columns every record carries without declaring them, so `/preview/{id}` is never reported as a
 * placeholder that names nothing.
 */
const IMPLICIT_FIELDS = ["id", "createdat", "updatedat", "deletedat"]

/** A field name as the placeholder may spell it: schema names and column names differ in case and underscores. */
function fieldKey(name: string): string {
  return name.replace(/_/g, "").toLowerCase()
}

function placeholdersOf(address: string): string[] {
  return [...address.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? "")
}

/** The address Studio resolves for an entry: the pattern when there is one, else the bare URL. */
function addressOf(entry: { url?: string; urlPattern?: string }): string {
  return [entry.urlPattern, entry.url].find((v) => v !== undefined && v !== "") ?? ""
}

function warningsForModel(
  model: string,
  address: string,
  declared: ReadonlySet<string> | undefined,
  hasLocales: boolean,
): string[] {
  const names = [...new Set(placeholdersOf(address))]
  const warnings: string[] = []
  if (names.includes("locale")) {
    if (!hasLocales) {
      warnings.push(`admin.livePreview for ${model} uses {locale}, but the project declares no locales, so it has nothing to fill it with.`)
    } else if (declared?.has("locale") === true) {
      warnings.push(`admin.livePreview for ${model} uses {locale}, and ${model} has a field named locale. The language being edited wins; the field is never read.`)
    }
  }
  if (declared === undefined) return warnings
  for (const name of names.filter((n) => n !== "locale")) {
    if (declared.has(fieldKey(name)) || IMPLICIT_FIELDS.includes(fieldKey(name))) continue
    warnings.push(`admin.livePreview for ${model} uses {${name}}, which names no field of ${model}, so it is written as nothing.`)
  }
  return warnings
}

/**
 * Preview placeholders that resolve to nothing, as warnings for a push to print.
 *
 * Studio fills `{name}` from the record's field of that name and writes nothing for a name it does
 * not find, so a typo is a preview that opens the wrong page rather than an error anyone sees. These
 * are warnings, not refusals: a project can have a reason (a field Studio fills that the schema does
 * not declare), and a preview that opens is not a push that should stop.
 */
export function previewPlaceholderWarnings(config: SupatypeProjectConfig, schema: PreviewSchema): string[] {
  const livePreview = config.admin?.livePreview
  if (livePreview === undefined) return []
  const hasLocales = (schema.locales ?? []).length > 0
  return Object.entries(livePreview)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([model, entry]) => {
      const fields = schema.models.find((m) => m.name === model)?.fields
      const declared = fields === undefined ? undefined : new Set(Object.keys(fields).map(fieldKey))
      return warningsForModel(model, addressOf(entry), declared, hasLocales)
    })
}

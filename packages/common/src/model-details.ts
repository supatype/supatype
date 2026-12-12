/**
 * What an app knows about the shape of its models: the document `supatype/generated/models.ts`
 * holds, and the one function that reads it.
 *
 * The CLI cuts the document from the engine's admin output and writes it into the project; this
 * file is the single place its type is declared, so what the CLI writes and what an app reads
 * cannot drift apart. The document is plain data and every array in the types is readonly, so the
 * `as const` literal in the generated file is assignable to {@link ModelDetailsDocument} as it is.
 *
 * The reader takes `unknown` because it is called with whatever the app passed. It checks the
 * version, skips what is malformed and gives back a frozen lookup, or says why it could not.
 * Nothing is registered at module level: reading is a pure function of its input.
 */

import type { ChildKind, ChildOperation, VersionLabels } from "@supatype/shared"
import { isModelKeyColumn, type ModelKeyColumn } from "@supatype/shared/link-columns"

/** Every input type a field can name. A name outside this list is not read, rather than guessed at. */
export const MODEL_FIELD_WIDGETS = [
  "text", "textarea", "number", "boolean", "date", "datetime", "select", "richtext", "image", "file",
  "relation", "multirelation", "json", "blocks", "publish", "slug", "derivedText", "email", "url", "uuid",
  "color", "xml", "code", "currency", "button", "duration", "geopoint",
] as const

export type ModelFieldWidget = (typeof MODEL_FIELD_WIDGETS)[number]

/** Bounds a field declares. */
export interface ModelFieldValidation {
  readonly maxLength?: number
  readonly minLength?: number
  readonly maxItems?: number
  readonly minItems?: number
  readonly min?: number | string
  readonly max?: number | string
}

/** One block a blocks field may hold, with the fields inside it. */
export interface ModelBlockType {
  readonly name: string
  readonly label: string
  readonly icon?: string
  readonly fields: readonly ModelFieldDetails[]
}

export type { ModelKeyColumn }

/** Field-specific options. Only the keys named here are carried. */
export interface ModelFieldOptions {
  readonly target?: string
  readonly cardinality?: string
  readonly foreignKey?: string
  readonly junctionTable?: string
  readonly localKey?: string
  /** A relation to a composite-key model: its link columns, in the target's key order. */
  readonly keyColumns?: readonly ModelKeyColumn[]
  /** A many-to-many through a composite-key model: this side's junction columns. */
  readonly localKeys?: readonly string[]
  /** A many-to-many through a composite-key model: the other side's junction columns. */
  readonly foreignKeys?: readonly string[]
  readonly values?: readonly string[]
  readonly bucket?: string
  readonly currency?: boolean
  readonly step?: string
  readonly dimensions?: number
  readonly from?: string
  readonly sources?: readonly string[]
  readonly multiline?: boolean
  readonly template?: string
  readonly studioTimestampDefault?: string
  readonly displayField?: string
  readonly blockTypes?: readonly ModelBlockType[]
}

/** One field of a model, with what an input and a list column need. */
export interface ModelFieldDetails {
  readonly name: string
  readonly label: string
  readonly widget: ModelFieldWidget
  readonly required: boolean
  readonly readOnly: boolean
  /** True when the value is fixed once the record exists: a form draws it read only on edit. Left out otherwise. */
  readonly immutable?: boolean
  readonly localized: boolean
  readonly showInList: boolean
  readonly filterable: boolean
  readonly sortable: boolean
  readonly options?: ModelFieldOptions
  readonly validation?: ModelFieldValidation
}

/**
 * A `HasMany` or `HasOne` relation whose rows are written together with the model: its field, what
 * may be done to them and the most per call (1 for a `HasOne`, which has no `delete`).
 */
export interface ModelChildDetails {
  readonly field: string
  /** Left out by a document written before has-one children, which the reader takes as `hasMany`: it always fills it. */
  readonly kind?: ChildKind
  readonly ops: readonly ChildOperation[]
  readonly max: number
  /**
   * The child's field that links back to this model, when the child has more than one and the schema
   * names which is this relation's (`via`). Left out when the child has a single link back.
   */
  readonly via?: string
}

/** What a versioned model keeps: whether it holds drafts, how versions are labelled and which relations' rows each one holds. */
export interface ModelVersionsDetails {
  readonly drafts: boolean
  readonly labels?: VersionLabels
  readonly include?: readonly string[]
}

/** The order a list starts in. */
export interface ModelDefaultSort {
  readonly field: string
  readonly direction: "asc" | "desc"
}

export interface ModelDetails {
  readonly name: string
  readonly tableName: string
  /** What the app calls one record: the project's own word, or the one made from the model's name. */
  readonly label: string
  /** What the app calls many records, made the same way. */
  readonly labelPlural: string
  /** Every key column, in declaration order. */
  readonly primaryKey: readonly string[]
  readonly listColumns: readonly string[]
  readonly searchFields: readonly string[]
  readonly defaultSort: ModelDefaultSort | null
  readonly singleton: boolean
  /** True when the caller types the key; false when the database fills it, so a form does not ask. */
  readonly primaryKeyTyped: boolean
  readonly fields: readonly ModelFieldDetails[]
  /** The relations written together with a record of this model (`children` in the schema). Left out when none. */
  readonly children?: readonly ModelChildDetails[]
  /** What the model's `versions` declares. Left out when the model keeps no versions. */
  readonly versions?: ModelVersionsDetails
}

/** The document the generated `models.ts` holds. */
export interface ModelDetailsDocument {
  readonly version: 1
  readonly models: readonly ModelDetails[]
}

/**
 * A document from a generator newer than these packages: a version they do not know. Accepted by
 * the types so a generated file still compiles against older packages, and then refused at run time
 * with the fix named, rather than read by rules it was not written for.
 */
export interface UnrecognisedModelDetailsDocument {
  readonly version: number
  readonly models: unknown
}

/** A document read and checked: frozen, with the two lookups an input or a table needs. */
export interface ModelDetailsLookup {
  readonly version: 1
  readonly models: readonly ModelDetails[]
  /** A model by its table name. */
  model(table: string): ModelDetails | undefined
  /** A field of the model for `table`, by name. */
  field(table: string, name: string): ModelFieldDetails | undefined
}

export type ModelDetailsRefusal = "missing" | "malformed" | "unsupported-version"

export type ModelDetailsReading =
  | { readonly ok: true; readonly lookup: ModelDetailsLookup }
  | { readonly ok: false; readonly reason: ModelDetailsRefusal; readonly message: string }

const SUPPORTED_VERSION = 1

type Guard = (value: unknown) => boolean
type JsonObject = Record<string, unknown>
type GuardTable = Readonly<Record<string, Guard>>

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

const isString: Guard = (v) => typeof v === "string"
const isNumber: Guard = (v) => typeof v === "number"
const isBoolean: Guard = (v) => typeof v === "boolean"
const isNumberOrString: Guard = (v) => isNumber(v) || isString(v)
const isStringList: Guard = (v) => Array.isArray(v) && v.every(isString)
const isKeyColumns: Guard = (v) => Array.isArray(v) && v.every(isModelKeyColumn)

/** In the order the keys are written, so two reads of the same document agree on it. */
const OPTION_GUARDS: GuardTable = {
  target: isString, cardinality: isString, foreignKey: isString, junctionTable: isString, localKey: isString,
  keyColumns: isKeyColumns, localKeys: isStringList, foreignKeys: isStringList,
  values: isStringList, bucket: isString, currency: isBoolean, step: isString, dimensions: isNumber, from: isString,
  sources: isStringList, multiline: isBoolean, template: isString, studioTimestampDefault: isString,
  displayField: isString,
}

const VALIDATION_GUARDS: GuardTable = {
  maxLength: isNumber, minLength: isNumber, maxItems: isNumber, minItems: isNumber, min: isNumberOrString,
  max: isNumberOrString,
}

/** The entries of `raw` whose key is in `guards` and whose value passes it, in the table's order. */
function allowed(raw: JsonObject, guards: GuardTable): JsonObject {
  const out: JsonObject = {}
  for (const [key, passes] of Object.entries(guards)) {
    if (passes(raw[key])) out[key] = raw[key]
  }
  return out
}

/** True when every entry is one the table names and accepts, which is what {@link allowed} builds. */
function entriesPass(value: JsonObject, guards: GuardTable): boolean {
  return Object.entries(value).every(([key, item]) => guards[key]?.(item) === true)
}

function isValidation(value: unknown): value is ModelFieldValidation {
  return isObject(value) && entriesPass(value, VALIDATION_GUARDS)
}

function isOptions(value: unknown): value is ModelFieldOptions {
  if (!isObject(value)) return false
  const { blockTypes, ...scalars } = value
  return entriesPass(scalars, OPTION_GUARDS) && (blockTypes === undefined || Array.isArray(blockTypes))
}

function frozenList<T>(items: readonly T[]): readonly T[] {
  return Object.freeze([...items])
}

function stringsOf(value: unknown): readonly string[] {
  return Array.isArray(value) ? frozenList(value.filter((item): item is string => typeof item === "string")) : frozenList([])
}

function readValidation(raw: unknown): ModelFieldValidation | undefined {
  if (!isObject(raw)) return undefined
  const picked = allowed(raw, VALIDATION_GUARDS)
  return Object.keys(picked).length > 0 && isValidation(picked) ? Object.freeze(picked) : undefined
}

function readBlockType(raw: unknown): ModelBlockType | undefined {
  if (!isObject(raw)) return undefined
  const { name, label, icon, fields } = raw
  if (typeof name !== "string" || name === "" || typeof label !== "string" || !Array.isArray(fields)) return undefined
  return Object.freeze({
    name,
    label,
    ...(typeof icon === "string" && { icon }),
    fields: frozenList(fields.flatMap((f) => readField(f) ?? [])),
  })
}

/** `keyColumns` rebuilt entry by entry and frozen, so a key the engine adds to one stays out. */
function readKeyColumns(picked: JsonObject): JsonObject {
  const list = picked["keyColumns"]
  if (!Array.isArray(list)) return picked
  const cut = list.flatMap((c) =>
    isObject(c) ? [Object.freeze({ column: c["column"], references: c["references"], shared: c["shared"] })] : [],
  )
  return { ...picked, keyColumns: frozenList(cut) }
}

function readOptions(raw: unknown): ModelFieldOptions | undefined {
  if (!isObject(raw)) return undefined
  const types = Array.isArray(raw["blockTypes"]) ? raw["blockTypes"].flatMap((b) => readBlockType(b) ?? []) : []
  const out: JsonObject = { ...readKeyColumns(allowed(raw, OPTION_GUARDS)), ...(types.length > 0 && { blockTypes: frozenList(types) }) }
  return Object.keys(out).length > 0 && isOptions(out) ? Object.freeze(out) : undefined
}

function isWidget(value: unknown): value is ModelFieldWidget {
  return MODEL_FIELD_WIDGETS.some((widget) => widget === value)
}

function readField(raw: unknown): ModelFieldDetails | undefined {
  if (!isObject(raw)) return undefined
  const { name, label, widget } = raw
  if (typeof name !== "string" || name === "" || typeof label !== "string" || !isWidget(widget)) return undefined
  const options = readOptions(raw["options"])
  const validation = readValidation(raw["validation"])
  return Object.freeze({
    name,
    label,
    widget,
    required: raw["required"] === true,
    readOnly: raw["readOnly"] === true,
    ...(raw["immutable"] === true && { immutable: true }),
    localized: raw["localized"] === true,
    showInList: raw["showInList"] === true,
    filterable: raw["filterable"] === true,
    sortable: raw["sortable"] === true,
    ...(options !== undefined && { options }),
    ...(validation !== undefined && { validation }),
  })
}

function readSort(raw: unknown): ModelDefaultSort | null {
  if (!isObject(raw) || typeof raw["field"] !== "string") return null
  const direction = raw["direction"]
  return direction === "asc" || direction === "desc" ? Object.freeze({ field: raw["field"], direction }) : null
}

/** A model's label is text with something in it: the generator always writes words. */
function isWords(value: unknown): value is string {
  return typeof value === "string" && value !== ""
}

const CHILD_OPERATION_NAMES: readonly ChildOperation[] = ["create", "update", "delete"]

function isChildOperation(value: unknown): value is ChildOperation {
  return CHILD_OPERATION_NAMES.some((name) => name === value)
}

function readChild(raw: unknown): ModelChildDetails | undefined {
  if (!isObject(raw)) return undefined
  const { field, ops, max } = raw
  if (typeof field !== "string" || field === "" || typeof max !== "number" || !Array.isArray(ops)) return undefined
  const known = ops.filter(isChildOperation)
  const kind: ChildKind = raw["kind"] === "hasOne" ? "hasOne" : "hasMany"
  const via = raw["via"]
  const link = typeof via === "string" && via !== "" ? { via } : {}
  return known.length === 0 ? undefined : Object.freeze({ field, kind, ops: frozenList(known), max, ...link })
}

/** The model's `versions`, or `undefined` when it keeps none. A label other than `semver` and a non-text relation name are skipped. */
function readVersions(raw: unknown): ModelVersionsDetails | undefined {
  if (!isObject(raw) || typeof raw["drafts"] !== "boolean") return undefined
  const include = stringsOf(raw["include"])
  return Object.freeze({
    drafts: raw["drafts"],
    ...(raw["labels"] === "semver" && { labels: "semver" as const }),
    ...(include.length > 0 && { include }),
  })
}

/** The model's children, malformed entries skipped; `undefined` when none are left, so the key stays absent. */
function readChildren(raw: unknown): readonly ModelChildDetails[] | undefined {
  const children = Array.isArray(raw) ? raw.flatMap((c) => readChild(c) ?? []) : []
  return children.length > 0 ? frozenList(children) : undefined
}

function readModel(raw: unknown): ModelDetails | undefined {
  if (!isObject(raw)) return undefined
  const { name, tableName, label, labelPlural, fields } = raw
  if (typeof name !== "string" || name === "" || typeof tableName !== "string" || tableName === "") return undefined
  if (!isWords(label) || !isWords(labelPlural) || !Array.isArray(fields)) return undefined
  const primaryKey = stringsOf(raw["primaryKey"])
  if (primaryKey.length === 0) return undefined
  const children = readChildren(raw["children"])
  const versions = readVersions(raw["versions"])
  return Object.freeze({
    name,
    tableName,
    label,
    labelPlural,
    primaryKey,
    listColumns: stringsOf(raw["listColumns"]),
    searchFields: stringsOf(raw["searchFields"]),
    defaultSort: readSort(raw["defaultSort"]),
    singleton: raw["singleton"] === true,
    primaryKeyTyped: raw["primaryKeyTyped"] === true,
    fields: frozenList(fields.flatMap((f) => readField(f) ?? [])),
    ...(children !== undefined && { children }),
    ...(versions !== undefined && { versions }),
  })
}

/** The models, the first of any two for one table kept, since a lookup by table has one answer. */
function readModels(raw: readonly unknown[]): readonly ModelDetails[] {
  const byTable = new Map<string, ModelDetails>()
  for (const entry of raw) {
    const model = readModel(entry)
    if (model !== undefined && !byTable.has(model.tableName)) byTable.set(model.tableName, model)
  }
  return frozenList([...byTable.values()])
}

function lookupOf(models: readonly ModelDetails[]): ModelDetailsLookup {
  const byTable = new Map(models.map((m) => [m.tableName, m]))
  return Object.freeze({
    version: SUPPORTED_VERSION,
    models,
    model: (table: string) => byTable.get(table),
    field: (table: string, name: string) => byTable.get(table)?.fields.find((f) => f.name === name),
  })
}

const reportedVersions = new Set<unknown>()

/** Said once per version, so a page that reads the document many times does not repeat it. */
function reportUnsupported(version: unknown, message: string): void {
  if (reportedVersions.has(version)) return
  reportedVersions.add(version)
  console.warn(`[supatype] ${message}`)
}

const MISSING =
  "No model details were given. Import `models` from your generated `supatype/generated/models` file " +
  "and pass it to <SupatypeProvider models={models}>."

const MALFORMED =
  "The model details are not a generated models document. Run `supatype generate` and pass the `models` it writes."

function unsupportedMessage(version: unknown): string {
  return (
    `The model details are version ${String(version)}, which these packages do not read. ` +
    "Upgrade the @supatype packages, or run `supatype generate` with the CLI that matches them."
  )
}

/**
 * Read what an app passed as its model details.
 *
 * Nothing at all is `missing`. Something that is not a document is `malformed`. A version this
 * code does not know is `unsupported-version`, reported once on the console, and its contents are
 * not read: a newer shape read by older rules is how a form starts drawing the wrong inputs.
 * Parts of a good document that are malformed are skipped.
 */
export function readModelDetails(input: unknown): ModelDetailsReading {
  if (input === undefined || input === null) return { ok: false, reason: "missing", message: MISSING }
  if (!isObject(input) || !Array.isArray(input["models"]) || input["version"] === undefined) {
    return { ok: false, reason: "malformed", message: MALFORMED }
  }
  const version = input["version"]
  if (version !== SUPPORTED_VERSION) {
    const message = unsupportedMessage(version)
    reportUnsupported(version, message)
    return { ok: false, reason: "unsupported-version", message }
  }
  return { ok: true, lookup: lookupOf(readModels(input["models"])) }
}

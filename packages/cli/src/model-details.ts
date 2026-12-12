/**
 * The engine's admin document, cut down to what an app needs to draw its models.
 *
 * `admin-config.json` is Studio's document. Beside field labels and input types it holds who may
 * open Studio, the project's name, bucket names, publishing settings, hooks, indexes and
 * constraints, and none of that belongs in an app's bundle. So the cut is an allow-list: every
 * object it returns is built by naming the keys it copies. Nothing is deleted from a copy, which
 * means a key the engine adds later stays out until someone names it here.
 *
 * The result is typed by `@supatype/common`, the one place the shape is declared. This file imports
 * it as types only, so the published CLI carries no copy of it and no runtime dependency on it.
 *
 * A model's two labels are always words. Where the project set none the engine sends null, and the
 * words come from `@supatype/shared`, the same rule Studio uses, so every app shows what Studio shows.
 *
 * The input is JSON from another program, so every step checks what it reads and skips what it
 * cannot use. It does not guess: a model or field with no usable name is left out.
 */
import {
  isArrayOf,
  isBoolean,
  isModelKeyColumn,
  isJsonObject,
  isNumber,
  isOneOf,
  isShape,
  isString,
  MAX_CHILDREN,
  modelLabels,
  optional,
  type Guard,
  type Optional,
} from "@supatype/shared"
import { astModels, objectAt } from "@supatype/schema-extract/ast-read"
import { childKindOf, childrenOf, readChild } from "@supatype/schema-extract/model-mcp-children"
import { resolveVersionsOptions } from "./model-versioning.js"
import type {
  ModelBlockType,
  ModelChildDetails,
  ModelDefaultSort,
  ModelDetails,
  ModelDetailsDocument,
  ModelFieldDetails,
  ModelFieldOptions,
  ModelFieldValidation,
  ModelKeyColumn,
  ModelVersionsDetails,
  ModelFieldWidget,
} from "@supatype/common"

const DOCUMENT_VERSION = 1

/** The input types an app can draw. Written out here because the common package is read as types only. */
const WIDGETS = [
  "text", "textarea", "number", "boolean", "date", "datetime", "select", "richtext", "image", "file",
  "relation", "multirelation", "json", "blocks", "publish", "slug", "derivedText", "email", "url", "uuid",
  "color", "xml", "code", "currency", "button", "duration", "geopoint",
] as const

type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

/**
 * Fails to compile when the list above and common's `ModelFieldWidget` differ, in either direction:
 * a name here that common does not know, or one common knows that is missing here.
 */
const WIDGET_LISTS_AGREE: Equal<(typeof WIDGETS)[number], ModelFieldWidget> = true
void WIDGET_LISTS_AGREE

const isStringList = isArrayOf(isString)
const isNumberOrString = (value: unknown): value is number | string => isNumber(value) || isString(value)

/** In the order the keys are written, which is the order they come out in. */
const OPTION_SHAPE = {
  target: optional(isString),
  cardinality: optional(isString),
  foreignKey: optional(isString),
  junctionTable: optional(isString),
  localKey: optional(isString),
  keyColumns: optional(isArrayOf(isModelKeyColumn)),
  localKeys: optional(isStringList),
  foreignKeys: optional(isStringList),
  values: optional(isStringList),
  bucket: optional(isString),
  currency: optional(isBoolean),
  step: optional(isString),
  dimensions: optional(isNumber),
  from: optional(isString),
  sources: optional(isStringList),
  multiline: optional(isBoolean),
  template: optional(isString),
  studioTimestampDefault: optional(isString),
  displayField: optional(isString),
}

const VALIDATION_SHAPE = {
  maxLength: optional(isNumber),
  minLength: optional(isNumber),
  maxItems: optional(isNumber),
  minItems: optional(isNumber),
  min: optional(isNumberOrString),
  max: optional(isNumberOrString),
}

/**
 * Fail to compile when an allow-list here and the matching type in common name different keys, in
 * either direction: a key common's type has that is never copied, or one copied that it does not know.
 * Block types are copied apart from the scalar options, so they are added to the options' side.
 */
const OPTION_KEYS_AGREE: Equal<keyof typeof OPTION_SHAPE | "blockTypes", keyof ModelFieldOptions> = true
const VALIDATION_KEYS_AGREE: Equal<keyof typeof VALIDATION_SHAPE, keyof ModelFieldValidation> = true
void OPTION_KEYS_AGREE
void VALIDATION_KEYS_AGREE

const isScalarOptions: Guard<ModelFieldOptions> = isShape(OPTION_SHAPE)
const isValidation: Guard<ModelFieldValidation> = isShape(VALIDATION_SHAPE)
const isSortDirection = isOneOf(["asc", "desc"] as const)

/** The entries of `raw` the shape names whose value passes, in the shape's key order. */
function pick(raw: Record<string, unknown>, shape: Readonly<Record<string, Optional<unknown>>>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(shape)) {
    const value = raw[key]
    if (value !== undefined && field.optional(value)) out[key] = value
  }
  return out
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined
}

/** The engine's widget name as the app's input type: matched without regard to case, text if unknown. */
function widgetOf(raw: string): ModelFieldWidget {
  const lower = raw.toLowerCase()
  return WIDGETS.find((widget) => widget.toLowerCase() === lower) ?? "text"
}

function cutValidation(raw: unknown): ModelFieldValidation | undefined {
  if (!isJsonObject(raw)) return undefined
  const picked = pick(raw, VALIDATION_SHAPE)
  return Object.keys(picked).length > 0 && isValidation(picked) ? picked : undefined
}

function cutBlockType(raw: unknown): ModelBlockType | undefined {
  if (!isJsonObject(raw)) return undefined
  const name = nonEmptyString(raw["name"])
  const label = raw["label"]
  const fields = raw["fields"]
  if (name === undefined || !isString(label) || !Array.isArray(fields)) return undefined
  const icon = nonEmptyString(raw["icon"])
  return { name, label, ...(icon !== undefined && { icon }), fields: fields.flatMap((f) => cutField(f) ?? []) }
}

/** `keyColumns` rebuilt entry by entry, so a key the engine adds to one stays out like any other. */
function cutKeyColumns(picked: Record<string, unknown>): Record<string, unknown> {
  const list = picked["keyColumns"]
  if (!Array.isArray(list)) return picked
  const cut = list.filter(isModelKeyColumn).map(({ column, references, shared }) => ({ column, references, shared }))
  return { ...picked, keyColumns: cut }
}

function cutOptions(raw: unknown): ModelFieldOptions | undefined {
  if (!isJsonObject(raw)) return undefined
  const scalars = cutKeyColumns(pick(raw, OPTION_SHAPE))
  const types = Array.isArray(raw["blockTypes"]) ? raw["blockTypes"].flatMap((b) => cutBlockType(b) ?? []) : []
  if (!isScalarOptions(scalars)) return undefined
  const options: ModelFieldOptions = { ...scalars, ...(types.length > 0 && { blockTypes: types }) }
  return Object.keys(options).length > 0 ? options : undefined
}

/** One field, or undefined when it is not an object or has no name, label or input type. */
function cutField(raw: unknown): ModelFieldDetails | undefined {
  if (!isJsonObject(raw)) return undefined
  const name = nonEmptyString(raw["name"])
  const label = raw["label"]
  const widget = raw["widget"]
  if (name === undefined || !isString(label) || !isString(widget)) return undefined
  const options = cutOptions(raw["options"])
  const validation = cutValidation(raw["validation"])
  return {
    name,
    label,
    widget: widgetOf(widget),
    required: raw["required"] === true,
    readOnly: raw["readOnly"] === true,
    ...(raw["immutable"] === true && { immutable: true }),
    localized: raw["localized"] === true,
    showInList: raw["showInList"] === true,
    filterable: raw["filterable"] === true,
    sortable: raw["sortable"] === true,
    ...(options !== undefined && { options }),
    ...(validation !== undefined && { validation }),
  }
}

/** The engine's key: one column name or a list of them, as an older engine sent one. */
function keyColumns(raw: unknown): readonly string[] {
  if (isString(raw)) return raw === "" ? [] : [raw]
  return isStringList(raw) && raw.every((column) => column !== "") ? raw : []
}

function cutSort(raw: unknown): ModelDefaultSort | null {
  if (!isJsonObject(raw)) return null
  const field = nonEmptyString(raw["field"])
  const direction = raw["direction"]
  return field !== undefined && isSortDirection(direction) ? { field, direction } : null
}

function stringsOf(raw: unknown): readonly string[] {
  return isStringList(raw) ? raw : []
}

/** A label as the engine sends it: the project's own text, or null where it set none. Anything else is not one. */
function isEngineLabel(raw: unknown): raw is string | null {
  return raw === null || isString(raw)
}

function cutModel(raw: unknown): ModelDetails | undefined {
  if (!isJsonObject(raw)) return undefined
  const name = nonEmptyString(raw["name"])
  const tableName = nonEmptyString(raw["tableName"])
  const own = raw["label"]
  const ownPlural = raw["labelPlural"]
  const primaryKey = keyColumns(raw["primaryKey"])
  const fields = raw["fields"]
  if (name === undefined || tableName === undefined || !isEngineLabel(own) || !isEngineLabel(ownPlural)) return undefined
  if (primaryKey.length === 0 || !Array.isArray(fields)) return undefined
  return {
    name,
    tableName,
    ...modelLabels(name, { label: own, labelPlural: ownPlural }),
    primaryKey,
    listColumns: stringsOf(raw["listColumns"]),
    searchFields: stringsOf(raw["searchFields"]),
    defaultSort: cutSort(raw["defaultSort"]),
    singleton: raw["singleton"] === true,
    primaryKeyTyped: raw["primaryKeyTyped"] === true,
    fields: fields.flatMap((f) => cutField(f) ?? []),
  }
}

/**
 * The model details for an app, from the engine's admin document.
 *
 * An input that is not an object, or is not version 1, gives a document with no models rather than
 * an error: `push` is writing files and a document it cannot read is not a reason to stop it.
 */
export function modelDetailsDocument(admin: unknown, ast?: unknown): ModelDetailsDocument {
  const models =
    isJsonObject(admin) && admin["version"] === DOCUMENT_VERSION && Array.isArray(admin["models"])
      ? admin["models"].flatMap((m) => cutModel(m) ?? [])
      : []
  return { version: DOCUMENT_VERSION, models: models.map((model) => withSchemaDetails(model, ast)) }
}

/** The relations the model's schema declares in `children`, as the app's forms read them. Empty when it declares none. */
function childDetails(declared: Record<string, unknown>): ModelChildDetails[] {
  return Object.entries(childrenOf(declared) ?? {}).map(([field, entry]) => {
    const { ops, max, via } = readChild(entry)
    const kind = childKindOf(declared, field) ?? "hasMany"
    return { field, kind, ops, max: kind === "hasOne" ? 1 : (max ?? MAX_CHILDREN), ...(via !== undefined && via !== "" && { via }) }
  })
}

/** What the model's `versions` declares, or none when it keeps no versions. */
function versionsDetails(declared: Record<string, unknown>): ModelVersionsDetails | undefined {
  const versions = resolveVersionsOptions(objectAt(declared, "options")?.["versions"])
  if (versions === undefined) return undefined
  return {
    drafts: versions.drafts,
    ...(versions.labels !== undefined && { labels: versions.labels }),
    ...(versions.include !== undefined && { include: versions.include }),
  }
}

/** The model with what its schema declares beyond the engine's document: its `children` and `versions`. Unchanged when it declares neither. */
function withSchemaDetails(model: ModelDetails, ast: unknown): ModelDetails {
  const declared = astModels(ast).find((candidate) => candidate["name"] === model.name)
  if (declared === undefined) return model
  const children = childDetails(declared)
  const versions = versionsDetails(declared)
  return { ...model, ...(children.length > 0 && { children }), ...(versions !== undefined && { versions }) }
}

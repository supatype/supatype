import type { SupatypeClient } from "@supatype/client"
import type { FieldConfig, ModelConfig } from "../config.js"
import { sameValue } from "./changedFields.js"
import { isJsonObject } from "./json.js"
import type { RecordError } from "./publishing.js"
import { keyedFrom, keyFields, keyValues, recordIdOf, whereAnyRecord, whereRecord, type KeyedModel } from "./record-key.js"
import { modelFor } from "./relation-link.js"

/**
 * A many-to-many field's links, which live in a junction table and not in the record.
 *
 * The field's form value is the list of linked target ids, each named as `record-key.ts` names a
 * record, so a target keyed on a field other than `id`, or on several fields, reads and writes the
 * same way. The junction holds one column per key field on each side, in key order: `localKey` or
 * `localKeys` for the record being edited, `foreignKey` or `foreignKeys` for the target.
 *
 * This module is the one place that reads or writes a junction. The record's own write never carries
 * the field (`serializeRecordForApi` leaves it out); the links are written after it, as the difference
 * between what was loaded and what the form now holds.
 */

/** Where one field's links are stored: the junction table and the columns that name each side. */
export interface Junction {
  table: string
  owner: KeyedModel
  target: KeyedModel
  ownerColumns: string[]
  targetColumns: string[]
}

/** A link read or write that failed, and which field it was for. */
export interface LinkFailure {
  field: FieldConfig
  stage: "read" | "write"
  error: RecordError
}

/** The links each field holds in the junction (by field name) and what could not be read or written. */
export interface LinkResult {
  linked: Record<string, string[]>
  failures: LinkFailure[]
}

/** Whether a field is the many-to-many side of a relation, stored in a junction table. */
export function isManyToMany(field: FieldConfig): boolean {
  return field.widget === "multirelation" && field.options?.["cardinality"] === "manyToMany"
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string" && v !== "")
}

/** The junction columns for one side: the list the engine emits for a composite key, else the single one. */
function columnsFor(field: FieldConfig, list: string, single: string): string[] | undefined {
  const many = field.options?.[list]
  if (isTextList(many)) return many
  const one = field.options?.[single]
  return typeof one === "string" && one !== "" ? [one] : undefined
}

/**
 * Where `field`'s links of `owner` are stored. Undefined when the config does not settle it: not a
 * many-to-many field, no junction table or target model, or a side whose columns do not match the
 * number of fields in that model's key.
 */
export function junctionOf(models: readonly ModelConfig[], owner: ModelConfig, field: FieldConfig): Junction | undefined {
  if (!isManyToMany(field)) return undefined
  const table = field.options?.["junctionTable"]
  const target = modelFor(models, field.options?.["target"])
  const ownerColumns = columnsFor(field, "localKeys", "localKey")
  const targetColumns = columnsFor(field, "foreignKeys", "foreignKey")
  if (typeof table !== "string" || target === undefined || ownerColumns === undefined || targetColumns === undefined) return undefined
  if (ownerColumns.length !== keyFields(owner).length || targetColumns.length !== keyFields(target).length) return undefined
  return { table, owner, target, ownerColumns, targetColumns }
}

/** The many-to-many fields of `model` with a junction the config settles. */
function linkedFields(models: readonly ModelConfig[], model: ModelConfig): Array<{ field: FieldConfig; junction: Junction }> {
  return model.fields.flatMap((field) => {
    const junction = junctionOf(models, model, field)
    return junction === undefined ? [] : [{ field, junction }]
  })
}

/** The ids a form value holds, as text; none for a value that is not a list. */
export function linkIds(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : []
}

/** `values` of `columns`, as the row a junction holds. */
function rowOf(columns: readonly string[], values: readonly string[]): Record<string, string> {
  return Object.fromEntries(columns.map((column, i) => [column, values[i] ?? ""]))
}

/** The junction row for one link: the owner's key values and the target's. */
function linkRow(junction: Junction, ownerId: string, targetId: string): Record<string, string> {
  return {
    ...rowOf(junction.ownerColumns, keyValues(junction.owner, ownerId)),
    ...rowOf(junction.targetColumns, keyValues(junction.target, targetId)),
  }
}

// ─── Load ────────────────────────────────────────────────────────────────────────────────────────

/** The target ids the junction links to the record, or why they could not be read. */
async function readLinks(client: SupatypeClient, junction: Junction, ownerId: string): Promise<string[] | RecordError> {
  const values = keyValues(junction.owner, ownerId)
  if (values.length === 0) return []
  const ownerKey = keyedFrom(junction.ownerColumns)
  const select = client.from(junction.table).select(junction.targetColumns.join(","))
  const result = await whereRecord(select, ownerKey, recordIdOf(ownerKey, rowOf(junction.ownerColumns, values)))
  const rows: unknown = result.data
  if (result.error !== null) return result.error
  if (!Array.isArray(rows)) return { message: "No data returned" }
  return rows.filter(isJsonObject).map((row) => targetIdOf(junction, row))
}

/** The target id a junction row names, read from its target columns. */
function targetIdOf(junction: Junction, row: Record<string, unknown>): string {
  const named = keyFields(junction.target).map((field, i): [string, unknown] => [field, row[junction.targetColumns[i] ?? ""]])
  return recordIdOf(junction.target, Object.fromEntries(named))
}

/** One failed attempt, as the error the reading or writing raised. */
function failureOf(error: unknown): RecordError {
  return { message: error instanceof Error ? error.message : "Request failed" }
}

function isRecordError(value: string[] | RecordError): value is RecordError {
  return !Array.isArray(value)
}

/** One field's links, as a result: read from the junction, or failed. */
async function loadOne(client: SupatypeClient, field: FieldConfig, junction: Junction, ownerId: string): Promise<LinkResult> {
  try {
    const read = await readLinks(client, junction, ownerId)
    if (isRecordError(read)) return { linked: {}, failures: [{ field, stage: "read", error: read }] }
    return { linked: { [field.name]: read }, failures: [] }
  } catch (error) {
    return { linked: {}, failures: [{ field, stage: "read", error: failureOf(error) }] }
  }
}

function merged(results: readonly LinkResult[]): LinkResult {
  return {
    linked: Object.fromEntries(results.flatMap((r) => Object.entries(r.linked))),
    failures: results.flatMap((r) => r.failures),
  }
}

/** The links each many-to-many field of the record holds, read side by side. A field that cannot be read is left out. */
export async function loadLinks(client: SupatypeClient, models: readonly ModelConfig[], model: ModelConfig, ownerId: string): Promise<LinkResult> {
  return merged(await Promise.all(linkedFields(models, model).map(({ field, junction }) => loadOne(client, field, junction, ownerId))))
}

/** `loaded` with the form values a failed create left unsaved put back over the links just read. */
export function withUnsavedLinks(model: ModelConfig, loaded: Record<string, unknown>, unsaved: Record<string, unknown>): Record<string, unknown> {
  const kept = model.fields.filter((f) => isManyToMany(f) && Array.isArray(unsaved[f.name]))
  return { ...loaded, ...Object.fromEntries(kept.map((f) => [f.name, unsaved[f.name]])) }
}

/** The many-to-many values of `values`, which a failed create hands to the page of the record it made. */
export function linkValuesOf(model: ModelConfig, values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(model.fields.filter(isManyToMany).map((f) => [f.name, linkIds(values[f.name])]))
}

// ─── Save ────────────────────────────────────────────────────────────────────────────────────────

/** What a field's save changes: the links to remove and the links to add. */
export interface LinkChange {
  removed: string[]
  added: string[]
}

/** The difference between the links the junction holds and the links the form now holds. */
export function diffLinks(before: readonly string[], after: readonly string[]): LinkChange {
  return { removed: before.filter((id) => !after.includes(id)), added: after.filter((id) => !before.includes(id)) }
}

/** The error of a write that failed, or null when it went through. */
async function removeLinks(client: SupatypeClient, junction: Junction, ownerId: string, removed: readonly string[]): Promise<RecordError | null> {
  if (removed.length === 0) return null
  const columns = [...junction.ownerColumns, ...junction.targetColumns]
  const ids = removed.map((id) => recordIdOf(keyedFrom(columns), linkRow(junction, ownerId, id)))
  const result = await whereAnyRecord(client.from(junction.table).delete(), keyedFrom(columns), ids)
  return result.error
}

async function addLinks(client: SupatypeClient, junction: Junction, ownerId: string, added: readonly string[]): Promise<RecordError | null> {
  if (added.length === 0) return null
  const result = await client.from(junction.table).insert(added.map((id) => linkRow(junction, ownerId, id)))
  return result.error
}

/** One field's change written: removals first, then additions; what the junction holds after, and why it stopped. */
async function writeChange(client: SupatypeClient, junction: Junction, ownerId: string, before: readonly string[], change: LinkChange): Promise<{ now: string[]; error: RecordError | null }> {
  const removeError = await removeLinks(client, junction, ownerId, change.removed)
  if (removeError !== null) return { now: [...before], error: removeError }
  const kept = before.filter((id) => !change.removed.includes(id))
  const addError = await addLinks(client, junction, ownerId, change.added)
  return addError === null ? { now: [...kept, ...change.added], error: null } : { now: kept, error: addError }
}

/** The links a field held when the form was loaded; undefined when they were never loaded. */
function baselineIds(baseline: Record<string, unknown> | null, field: FieldConfig, creating: boolean): string[] | undefined {
  if (creating) return []
  return baseline !== null && Array.isArray(baseline[field.name]) ? linkIds(baseline[field.name]) : undefined
}

/** A field whose links were never loaded cannot be diffed: saving them would add what is already there. */
function unloaded(field: FieldConfig): LinkFailure {
  return { field, stage: "write", error: { message: `The current ${field.label} links were not loaded, so they were not saved. Reload the record to edit them.` } }
}

/** One field's save: nothing when it did not change, else the difference written to its junction. */
async function saveOne(
  client: SupatypeClient,
  entry: { field: FieldConfig; junction: Junction },
  ownerId: string,
  forms: { values: Record<string, unknown>; baseline: Record<string, unknown> | null; creating: boolean },
): Promise<LinkResult> {
  const { field, junction } = entry
  const before = baselineIds(forms.baseline, field, forms.creating)
  const value = forms.values[field.name]
  if (before === undefined) return Array.isArray(value) ? { linked: {}, failures: [unloaded(field)] } : { linked: {}, failures: [] }
  const after = linkIds(value)
  if (sameValue(before, after)) return { linked: {}, failures: [] }
  try {
    const { now, error } = await writeChange(client, junction, ownerId, before, diffLinks(before, after))
    return { linked: { [field.name]: now }, failures: error === null ? [] : [{ field, stage: "write", error }] }
  } catch (error) {
    return { linked: { [field.name]: before }, failures: [{ field, stage: "write", error: failureOf(error) }] }
  }
}

/**
 * Write each changed many-to-many field's links for the record `ownerId`: delete the removed, insert
 * the added, leave the rest. `baseline` is the form as loaded or last saved; a new record has no
 * links to start from. A field that is read only, or that did not change, writes nothing.
 *
 * `linked` holds, for each field written, the links the junction holds afterwards: the new list when
 * the write went through, and what is still there when it did not, so a retry sends only what is
 * still missing.
 */
export async function saveLinks(
  client: SupatypeClient,
  models: readonly ModelConfig[],
  model: ModelConfig,
  ownerId: string,
  forms: { values: Record<string, unknown>; baseline: Record<string, unknown> | null; creating: boolean },
): Promise<LinkResult> {
  const writable = linkedFields(models, model).filter(({ field }) => field.readOnly !== true)
  const results: LinkResult[] = []
  for (const entry of writable) results.push(await saveOne(client, entry, ownerId, forms))
  return merged(results)
}

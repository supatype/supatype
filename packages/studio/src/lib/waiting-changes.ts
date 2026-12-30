import type { SupatypeClient } from "@supatype/client"
import type { ModelConfig, ModelVersionsConfig } from "../config.js"
import { isJsonObject, isNumber, isShape, isString } from "./json.js"
import { holdsLocale, isLocaleTimes, localeStates, publishableLocales, WHOLE_RECORD } from "./publishing.js"
import { idLabel, recordIdOfSnapshot, snapshotColumns, whereAnySnapshot, whereAnySnapshotVersion } from "./record-key.js"
import { namedRecordTitle } from "./record-title.js"

/** How many version rows of one model are read, newest first. */
export const WAITING_LIMIT = 1000
/** How many records or versions one request names, so its address stays short. */
const NAMED_PER_READ = 50

export type DraftModel = ModelConfig & { versions: ModelVersionsConfig }

/** A version row without its content. */
export interface VersionHead {
  recordId: string
  version: number
  created_at: string
  published_locales: Record<string, string>
  scheduled_locales: Record<string, string>
}

export type VersionContent = VersionHead & { data: Record<string, unknown> }

/** A record whose newest version is not live everywhere, and the older versions that are live. */
export interface Candidate {
  newest: VersionHead
  live: VersionHead[]
}

/** One record with a saved edit nobody has published. */
export interface WaitingChange {
  model: DraftModel
  recordId: string
  title: string
  version: number
  savedAt: string
  /** `edit` when something older of the record is live, `new` when nothing of it is. */
  kind: "edit" | "new"
  /** The languages to publish. Absent for a model that publishes as a whole. */
  locales?: string[]
}

export interface WaitingChanges {
  entries: WaitingChange[]
  /** A model had more versions than were read, so an edit may be missing. */
  incomplete: boolean
}

export interface WaitingLanguage {
  /** The project's language codes. */
  codes: string[]
  current: string
  default: string
}

export function isDraftModel(model: ModelConfig): model is DraftModel {
  return model.versions?.drafts === true
}

function newestFirst(a: VersionHead, b: VersionHead): number {
  return b.version - a.version
}

/** The version live for each language, once each. */
function liveVersions(ordered: readonly VersionHead[], locales: string[]): VersionHead[] {
  const found = locales.flatMap((l) => ordered.find((v) => l in v.published_locales) ?? [])
  return [...new Map(found.map((v) => [v.version, v])).values()]
}

/**
 * The records that may have an edit waiting: the newest version is neither live nor scheduled in
 * some language. Older drafts that a newer version replaced are not counted: only the newest is.
 */
export function candidatesFrom(heads: readonly VersionHead[], locales: string[]): Candidate[] {
  const records = new Map<string, VersionHead[]>()
  for (const head of heads) records.set(head.recordId, [...(records.get(head.recordId) ?? []), head])
  return [...records.values()].flatMap((rows) => {
    const ordered = [...rows].sort(newestFirst)
    const [newest] = ordered
    if (newest === undefined) return []
    const open = locales.some((l) => !(l in newest.published_locales) && !(l in newest.scheduled_locales))
    return open ? [{ newest, live: liveVersions(ordered, locales).filter((v) => v.version !== newest.version) }] : []
  })
}

/** What is waiting for one record, from its newest version and the live ones, or null for nothing. */
export function waitingIn(
  versions: ModelVersionsConfig,
  history: readonly VersionContent[],
  locales: string[],
): Pick<WaitingChange, "kind" | "locales"> | null {
  const ordered = [...history].sort(newestFirst)
  const [newest] = ordered
  if (newest === undefined) return null
  const states = localeStates(ordered, locales)
  const open = locales.filter((l) => states[l] === "pending" || states[l] === "absent")
  const held = open.filter((l) => states[l] === "pending" || holdsLocale(newest.data, versions, l))
  // A record with nothing in any language still has its shared fields to put out.
  const wanted = held.length === 0 && !locales.some((l) => holdsLocale(newest.data, versions, l)) ? open : held
  if (wanted.length === 0) return null
  const live = ordered.some((v) => Object.keys(v.published_locales).length > 0)
  return { kind: live ? "edit" : "new", ...(!locales.includes(WHOLE_RECORD) && { locales: wanted }) }
}

const isHeadRow = isShape({
  version: isNumber,
  created_at: isString,
  published_locales: isLocaleTimes,
  scheduled_locales: isLocaleTimes,
})

function headOf(model: DraftModel, row: Record<string, unknown>): VersionHead[] {
  const recordId = recordIdOfSnapshot(model, row)
  if (recordId === "" || !isHeadRow(row)) return []
  const { version, created_at, published_locales, scheduled_locales } = row
  return [{ recordId, version, created_at, published_locales, scheduled_locales }]
}

/** A read of the model's version rows: the columns naming the record, then `columns`. */
function versionRows(client: SupatypeClient, model: DraftModel, columns: string) {
  return client.from(model.versions.versionsTable).select(`${snapshotColumns(model).join(",")},${columns}`)
}

const HEAD_COLUMNS = "version,created_at,published_locales,scheduled_locales"

async function rowsOf(query: PromiseLike<{ data: Record<string, unknown>[] | null; error: { message: string } | null }>): Promise<Record<string, unknown>[]> {
  const result = await query
  if (result.error !== null) throw new Error(result.error.message)
  return result.data ?? []
}

function inChunks<T>(items: readonly T[]): T[][] {
  return Array.from({ length: Math.ceil(items.length / NAMED_PER_READ) }, (_, i) => items.slice(i * NAMED_PER_READ, (i + 1) * NAMED_PER_READ))
}

/** The published versions of these records, for when the newest rows did not reach back to them. */
async function publishedHeads(client: SupatypeClient, model: DraftModel, ids: string[]): Promise<VersionHead[]> {
  const reads = inChunks(ids).map((chunk) =>
    rowsOf(whereAnySnapshot(versionRows(client, model, HEAD_COLUMNS), model, chunk).eq("status", "published")),
  )
  return (await Promise.all(reads)).flat().flatMap((row) => headOf(model, row))
}

async function readCandidates(client: SupatypeClient, model: DraftModel, locales: string[]): Promise<{ candidates: Candidate[]; incomplete: boolean }> {
  if (snapshotColumns(model).length === 0) throw new Error(`The versions of ${model.name} cannot be read`)
  const rows = await rowsOf(
    versionRows(client, model, HEAD_COLUMNS)
      .order("created_at", { ascending: false })
      .order("version", { ascending: false })
      .limit(WAITING_LIMIT),
  )
  const heads = rows.flatMap((row) => headOf(model, row))
  const incomplete = rows.length >= WAITING_LIMIT
  const candidates = candidatesFrom(heads, locales)
  if (!incomplete || candidates.length === 0) return { candidates, incomplete }
  const published = await publishedHeads(client, model, candidates.map((c) => c.newest.recordId))
  return { candidates: candidatesFrom([...heads, ...published], locales), incomplete }
}

const versionKey = (recordId: string, version: number): string => `${recordId}\n${String(version)}`

const isContentRow = isShape({ version: isNumber, data: isJsonObject })

/** The content of exactly these versions, by record and version. */
async function readContent(client: SupatypeClient, model: DraftModel, wanted: readonly VersionHead[]): Promise<Map<string, Record<string, unknown>>> {
  const reads = inChunks(wanted).map((chunk) => rowsOf(whereAnySnapshotVersion(versionRows(client, model, "version,data"), model, chunk)))
  const rows = (await Promise.all(reads)).flat()
  return new Map(rows.flatMap((row) => (isContentRow(row) ? [[versionKey(recordIdOfSnapshot(model, row), row.version), row.data] as const] : [])))
}

function entryOf(
  model: DraftModel,
  candidate: Candidate,
  content: Map<string, Record<string, unknown>>,
  language: WaitingLanguage,
): WaitingChange[] {
  const history = [candidate.newest, ...candidate.live].flatMap((head) => {
    const data = content.get(versionKey(head.recordId, head.version))
    return data === undefined ? [] : [{ ...head, data }]
  })
  const newest = history[0]
  // Without the newest version's content there is nothing to name or compare.
  if (newest === undefined || newest.version !== candidate.newest.version) return []
  const waiting = waitingIn(model.versions, history, publishableLocales(model.versions, language.codes))
  if (waiting === null) return []
  const title = namedRecordTitle(model, newest.data, language.current, language.default) ?? idLabel(model, newest.recordId)
  return [{ model, recordId: newest.recordId, title, version: newest.version, savedAt: newest.created_at, ...waiting }]
}

async function readModel(client: SupatypeClient, model: DraftModel, language: WaitingLanguage): Promise<WaitingChanges> {
  const { candidates, incomplete } = await readCandidates(client, model, publishableLocales(model.versions, language.codes))
  const content = await readContent(client, model, candidates.flatMap((c) => [c.newest, ...c.live]))
  const entries = candidates.flatMap((c) => entryOf(model, c, content, language))
  return { entries: entries.sort((a, b) => b.savedAt.localeCompare(a.savedAt)), incomplete }
}

/**
 * Every record with an edit waiting, model by model, newest first. Row security decides what is
 * read: a model that cannot be read is left out, and only when every one fails is that an error.
 */
export async function readWaitingChanges(
  client: SupatypeClient,
  models: readonly ModelConfig[],
  language: WaitingLanguage,
): Promise<WaitingChanges> {
  const settled = await Promise.allSettled(models.filter(isDraftModel).map((model) => readModel(client, model, language)))
  const read = settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []))
  const failed = settled.find((result) => result.status === "rejected")
  if (read.length === 0 && failed !== undefined) throw failed.reason
  return { entries: read.flatMap((r) => r.entries), incomplete: read.some((r) => r.incomplete) }
}

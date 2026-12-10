/**
 * The primary key of every table, told to the client by generated code.
 *
 * `supatype push` writes `supatype/generated/client.ts`, which calls {@link registerModelKeys} at
 * import time, beside `registerFieldKinds` and `registerDraftModels`. Unlike the draft registry,
 * which lists only models that keep drafts, this one lists every model.
 *
 * # Why a write needs to know
 *
 * `increment` and `decrement` change one row, named by its primary key, through a database function
 * that takes the key as text. The client has to check that the caller's filter is an `eq` on that
 * key before anything is sent, so it has to know which column the key is.
 *
 * Nothing registered means `increment` and `decrement` refuse before sending: a client built from
 * `@supatype/client` directly, or from a generated file that predates this registry, does not know.
 */
import { isJsonObject } from "./json.js"

/** What the client needs of one model: the column its table is keyed by. */
export type ModelKey = {
  readonly primaryKey: string
}

/** The shape the generated file passes. Versioned so an older client declines a newer one. */
export type ModelKeysDocument = {
  readonly version: 1
  readonly tables: Readonly<Record<string, ModelKey>>
}

/** A document from a generator this client predates. Accepted so generated code compiles, then ignored. */
export type UnrecognisedModelKeysDocument = {
  readonly version: number
  readonly tables: unknown
}

const SUPPORTED_VERSION = 1

// Module level, as the field kinds and draft models are: the schema does not change between the
// clients a server builds per request.
let registered: ReadonlyMap<string, ModelKey> | null = null

/** One table's entry, or null when it is not a usable one. */
function modelKeyOf(entry: unknown): ModelKey | null {
  if (!isJsonObject(entry)) return null
  const primaryKey = entry["primaryKey"]
  return typeof primaryKey === "string" && primaryKey !== "" ? { primaryKey } : null
}

/**
 * Record every table's primary key. Called by generated code, not by hand.
 *
 * Checked as JSON whatever the type says, since plain JavaScript calls this too, and a version this
 * client does not know is ignored rather than read by the wrong rules.
 */
export function registerModelKeys(document: ModelKeysDocument | UnrecognisedModelKeysDocument): void {
  if (!isJsonObject(document) || document["version"] !== SUPPORTED_VERSION) return
  const declared = document["tables"]
  if (!isJsonObject(declared)) return

  const tables = new Map<string, ModelKey>()
  for (const [table, entry] of Object.entries(declared)) {
    const model = modelKeyOf(entry)
    if (model !== null) tables.set(table, model)
  }
  registered = tables
}

/** The key of `table`, or undefined when the client was not told of it. */
export function registeredModelKey(table: string): ModelKey | undefined {
  return registered?.get(table)
}

/** Forget what was registered. For tests, and for a process that switches projects. */
export function forgetRegisteredModelKeys(): void {
  registered = null
}

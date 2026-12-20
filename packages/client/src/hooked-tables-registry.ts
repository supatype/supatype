/**
 * Which tables run model hooks or field validators on a write, told to the client by generated code.
 *
 * `supatype push` writes `supatype/generated/client.ts`, which calls {@link registerHookedTables} at
 * import time, as it calls `registerFieldKinds`. The browser client has no use for it: its writes go
 * through the API, which runs the hooks. `@supatype/server` writes over a direct connection, which
 * the API never sees, so it reads this to refuse a write whose hooks would not run, naming them.
 *
 * Nothing registered means nothing is refused: a project that never generated the file gets no
 * protection, and the server client's docs say so.
 */
import { isJsonObject, isOneOf } from "./json.js"

/** The lifecycle events a model can hook, as the schema names them. The CLI's generator emits these names. */
const HOOK_EVENTS = ["beforeChange", "afterChange", "beforeDelete", "afterDelete"] as const

/** A lifecycle event a model can hook. */
export type HookEvent = (typeof HOOK_EVENTS)[number]

const isHookEvent = isOneOf(HOOK_EVENTS)

/** What runs when one table is written through the API. */
export type HookedTable = {
  /** The hooks the model declares. */
  readonly events: readonly HookEvent[]
  /** Whether the model declares field validators, which run with `beforeChange`. */
  readonly validators: boolean
}

/** The shape the generated file passes. Versioned so an older client declines a newer one. */
export type HookedTablesDocument = {
  readonly version: 1
  readonly tables: Readonly<Record<string, HookedTable>>
}

/** A document from a generator this client predates. Accepted so generated code compiles, then ignored. */
export type UnrecognisedHookedTablesDocument = {
  readonly version: number
  readonly tables: unknown
}

const SUPPORTED_VERSION = 1

// Module level, as the field kinds are: the schema does not change between the clients a server builds.
let registered: ReadonlyMap<string, HookedTable> | null = null

/** One table's entry, or null when it declares nothing that runs on a write. */
function hookedTableOf(entry: unknown): HookedTable | null {
  if (!isJsonObject(entry)) return null
  const declared = entry["events"]
  const events = Array.isArray(declared) ? declared.filter(isHookEvent) : []
  const validators = entry["validators"] === true
  return events.length > 0 || validators ? { events, validators } : null
}

/**
 * Record which tables run hooks or validators. Called by generated code, not by hand.
 *
 * Checked as JSON whatever the type says, since plain JavaScript calls this too, and a version this
 * client does not know is ignored rather than read by the wrong rules.
 */
export function registerHookedTables(document: HookedTablesDocument | UnrecognisedHookedTablesDocument): void {
  if (!isJsonObject(document) || document["version"] !== SUPPORTED_VERSION) return
  const declared = document["tables"]
  if (!isJsonObject(declared)) return

  const tables = new Map<string, HookedTable>()
  for (const [table, entry] of Object.entries(declared)) {
    const hooked = hookedTableOf(entry)
    if (hooked !== null) tables.set(table, hooked)
  }
  registered = tables
}

/** What runs when `table` is written through the API, or undefined when nothing does. */
export function registeredHookedTable(table: string): HookedTable | undefined {
  return registered?.get(table)
}

/** Forget what was registered. For tests, and for a process that switches projects. */
export function forgetRegisteredHookedTables(): void {
  registered = null
}

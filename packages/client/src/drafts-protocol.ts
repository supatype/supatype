/**
 * The app builder's preview and the Studio around it, reading drafts: a module of its own, apart from the
 * bridge's messages, so that `bridge.js` carries none of it. No message carries a credential: Studio
 * holds the preview link, the page asks Studio for a read and Studio answers with rows.
 */
import { BRIDGE_VERSION } from "./bridge-protocol.js"
import { isArrayOf, isNumber, isOneOf, isRecordOf, isShape, isString, optional } from "./json.js"

/** A table that keeps drafts, and the columns of its key. */
export interface DraftTable {
  table: string
  key: string[]
}

/** What a preview needs to ask for drafts: the API address its own reads go to, and the tables offered. */
export interface PreviewDrafts {
  apiUrl: string
  tables: DraftTable[]
}

/** Studio to page: ask for these tables' drafts, or, with no `drafts`, stop waiting because none are coming. */
export interface DraftsMessage {
  type: "supatype:drafts"
  v: typeof BRIDGE_VERSION
  drafts?: PreviewDrafts
}

/** A read of one table's drafts, as the page asks for it. Studio decides whether to make it. */
export interface DraftRead {
  /** Names the answer. */
  id: string
  method: "GET" | "HEAD"
  table: string
  /** The query string of the read, without its `?`. */
  query: string
  headers: Record<string, string>
}

export interface DraftReadMessage extends DraftRead {
  type: "supatype:draft-read"
  v: typeof BRIDGE_VERSION
}

/** What the API answered a draft read with. */
export interface DraftAnswer {
  status: number
  headers: Record<string, string>
  body: string
}

/** Studio to page: the answer to a read. Without an `answer`, the page keeps to its own request. */
export interface DraftRowsMessage {
  type: "supatype:draft-rows"
  v: typeof BRIDGE_VERSION
  id: string
  answer?: DraftAnswer
}

export function draftsMessage(drafts: PreviewDrafts | null): DraftsMessage {
  return { type: "supatype:drafts", v: BRIDGE_VERSION, ...(drafts !== null && { drafts }) }
}

export function draftReadMessage(read: DraftRead): DraftReadMessage {
  return { type: "supatype:draft-read", v: BRIDGE_VERSION, ...read }
}

export function draftRowsMessage(id: string, answer: DraftAnswer | null): DraftRowsMessage {
  return { type: "supatype:draft-rows", v: BRIDGE_VERSION, id, ...(answer !== null && { answer }) }
}

// The guards are built inside each parser, so that a bundle using none of them drops them all.
const header = <T extends string>(type: T) => ({
  type: isOneOf([type]),
  v: (version: unknown): version is typeof BRIDGE_VERSION => version === BRIDGE_VERSION,
})

// Each parser answers the message `value` is, when every field of it is valid; null for anything else.

export function parseDraftsMessage(value: unknown): DraftsMessage | null {
  const table = isShape({ table: isString, key: isArrayOf(isString) })
  const drafts = isShape({ apiUrl: isString, tables: isArrayOf(table) })
  const message = isShape({ ...header("supatype:drafts"), drafts: optional(drafts) })
  return message(value) ? value : null
}

export function parseDraftReadMessage(value: unknown): DraftReadMessage | null {
  const read = isShape({
    ...header("supatype:draft-read"),
    id: isString,
    method: isOneOf(["GET", "HEAD"]),
    table: isString,
    query: isString,
    headers: isRecordOf(isString),
  })
  return read(value) ? value : null
}

export function parseDraftRowsMessage(value: unknown): DraftRowsMessage | null {
  const answer = isShape({ status: isNumber, headers: isRecordOf(isString), body: isString })
  const message = isShape({ ...header("supatype:draft-rows"), id: isString, answer: optional(answer) })
  return message(value) ? value : null
}

import type { ExactColumns } from "./exact-columns.js"
import type { ChannelGrant } from "./channel-access.js"
import type { RefusalCode } from "./refusal-codes.js"
import type { SESSION_ENDED_CODE } from "./session-check.js"

/** Event types for database change notifications. */
export type ChangeEvent = "INSERT" | "UPDATE" | "DELETE"

/** A database change captured from logical replication. */
export interface WalChange {
  schema: string
  table: string
  event: ChangeEvent
  /** The new row data (null for DELETE). */
  newRecord: Record<string, unknown> | null
  /** The old row data (null for INSERT). */
  oldRecord: Record<string, unknown> | null
  /**
   * Columns whose values are carried as exact strings, and what the subscriber turns them into.
   *
   * Empty for a table with no bigint, numeric or money column, which is most of them.
   */
  exactColumns: ExactColumns
  /**
   * Each column's declared type, as wal2json reports it (`integer`, `numeric(12,2)`, ...).
   *
   * What a subscriber's column filter is compared by: `salary=gt.100000` is a numeric comparison
   * on a numeric column, not a string one.
   */
  columnTypes: Record<string, string>
  commitTimestamp: string
  /**
   * Where the change's transaction ends in the WAL, read from the slot row's `X/Y` (`lsnValue`).
   * Absent for a change fed in some other way, or a position that could not be read, which is then
   * never withheld from a join (see `committedBefore`).
   */
  commitLsn?: bigint | undefined
}

// ─── Client → Server messages ────────────────────────────────────────────────

export interface SubscribeMessage {
  type: "subscribe"
  channel: string
  event?: ChangeEvent | "*" | undefined
  /**
   * The table to watch, when the subscriber names one.
   *
   * Optional because it was not always sent, and a client that omits it still has its channel
   * name read as `schema:table`. Present, it wins: the channel is a name for a subscription, not
   * a statement about which table it concerns, and treating it as both meant a channel called
   * anything other than its table silently matched nothing.
   */
  table?: string | undefined
  schema?: string | undefined
  /**
   * Whether the join listens for row changes. True: its table is checked against the database.
   * False: a broadcast or presence join, which reads nothing from the database and is sent no row
   * change. Absent, from a client that predates it: a row join, never refused, as before the check,
   * except the 0.7.0 frame (a `table`, no `ref`), which is checked as a row join (FF-21).
   *
   * A client sends `table` on every join, row changes or not: with no row listener, the table its
   * channel name reads as. Checking every join refused broadcast and presence on any channel not
   * named after a table (R2-RB2).
   */
  changes?: boolean | undefined
  filter?: Record<string, string> | undefined
  /**
   * An assertion that the channel is private. The server enforces every declared channel whether
   * or not this is sent, so it never loosens anything; it only makes the join fail when no
   * declaration matches the name, which catches a typo in a channel name at once.
   */
  private?: boolean | undefined
  /**
   * The client's name for this request, echoed on the reply to it.
   *
   * Two joins on one channel name close together are otherwise answered by replies a client can
   * only tell apart by order. Optional, so a client that sends none is answered as it always was.
   */
  ref?: string | undefined
}

export interface UnsubscribeMessage {
  type: "unsubscribe"
  channel: string
}

export interface PresenceTrackMessage {
  type: "presence_track"
  channel: string
  payload: Record<string, unknown>
}

export interface PresenceUntrackMessage {
  type: "presence_untrack"
  channel: string
}

export interface BroadcastMessage {
  type: "broadcast"
  channel: string
  event: string
  payload: Record<string, unknown>
}

export interface AuthMessage {
  type: "auth"
  token: string
}

export type ClientMessage =
  | SubscribeMessage
  | UnsubscribeMessage
  | PresenceTrackMessage
  | PresenceUntrackMessage
  | BroadcastMessage
  | AuthMessage

// ─── Server → Client messages ────────────────────────────────────────────────

export interface ChangeEventMessage {
  type: "change"
  channel: string
  event: ChangeEvent
  payload: {
    old: Record<string, unknown> | null
    new: Record<string, unknown> | null
  }
  /**
   * Columns in this payload carried as exact strings, and the kind each one is.
   *
   * Sent with the change rather than looked up by the subscriber, because the database declared
   * these types and the frame is the only place that knowledge is certain. A client with no
   * generated types still reads the value correctly, and one with them gets a native bigint.
   *
   * Omitted when there are none, which keeps an ordinary frame the size it was.
   */
  exactColumns?: ExactColumns
  timestamp: string
}

export interface PresenceEventMessage {
  type: "presence"
  channel: string
  joins: PresenceEntry[]
  leaves: PresenceEntry[]
}

export interface PresenceEntry {
  user_id: string
  [key: string]: unknown
}

export interface BroadcastEventMessage {
  type: "broadcast"
  channel: string
  event: string
  payload: Record<string, unknown>
}

/**
 * The code of the notice sent to a channel when changes on it were skipped: the slot was moved past
 * a read that kept failing, so rows the client holds may be stale and it should read them again.
 * Also the name of the feature a server that sends it announces.
 */
export const CHANGES_SKIPPED = "changes_skipped"

export interface SystemMessage {
  type: "system"
  status: "ok" | "error"
  message: string
  /**
   * On a refusal or a withdrawal: why, as a fixed code a client acts on (`refusal-codes.ts`). The
   * sentence in `message` is for people and may change; this does not. With status `ok` it is a
   * notice (`CHANGES_SKIPPED`): something the client should know about a channel it still holds.
   */
  code?: RefusalCode | typeof CHANGES_SKIPPED | typeof SESSION_ENDED_CODE | undefined
  /** The `ref` of the request this replies to, when that request carried one. */
  ref?: string | undefined
  /**
   * What this server can do beyond the base protocol, on the first frame a socket receives. A
   * client that needs one (`private_channels`) checks for it rather than assume: an older server
   * ignores the flags it does not know and would admit what the client believes is guarded.
   */
  features?: string[] | undefined
  /**
   * The channel a refusal is about. The client fails only that channel; an error without one is
   * about the socket, and fails every channel on it.
   */
  channel?: string | undefined
}

export type ServerMessage =
  | ChangeEventMessage
  | PresenceEventMessage
  | BroadcastEventMessage
  | SystemMessage

// ─── Subscription tracking ───────────────────────────────────────────────────

export interface Subscription {
  channel: string
  /** Parsed as schema:table from the channel name. */
  schema: string
  table: string
  /** Event filter: "*" means all events. */
  event: ChangeEvent | "*"
  /** PostgREST-style column filters. */
  filter: Record<string, string>
  /** When the subscription was made, in epoch milliseconds; stamped by `ChannelManager.subscribe`. */
  createdAt?: number | undefined
  /**
   * The WAL insert position when the join was taken: changes committed at or before it are not
   * this subscription's (N-S5), as `lsnValue` reads it. Absent when it could not be read, and then
   * nothing is withheld.
   */
  startLsn?: bigint | undefined
  /** Set for a join that asked for no row changes (`changes: false`): no row change reaches it. */
  withoutRows?: true | undefined
  /**
   * What the caller may do on this channel, decided by the server when the join was accepted and
   * again whenever access is re-checked. Never read from a client frame. Absent only on a
   * subscription made outside the server, which is then refused every send.
   */
  access?: ChannelGrant | undefined
}

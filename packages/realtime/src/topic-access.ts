import type { Queryable } from "./channel-db.js"
import type { ChannelGrant } from "./channel-access.js"
import { sqlState } from "./drop-log.js"
import { isBoolean, isShape } from "./json.js"
import { refusal } from "./refusal-codes.js"
import type { ReservedKind } from "./topic-nudge.js"

/**
 * Who may join a topic's or a queue's wake-up channel. The rule is the topic's own `subscribe` rule
 * or the queue's own `receive` rule, which the engine compiled into `topics.allowed` and
 * `queues.allowed`; this runs it as the caller, the way a channel's join rule is run, and holds no
 * copy of it.
 */

/** What differs between the two: the operation of its own rule that admits a listener. */
const OPERATION: Record<ReservedKind, "subscribe" | "receive"> = { topic: "subscribe", queue: "receive" }

/**
 * The `declaration` of a topic or queue channel's grant. Neither is a channel declaration, but the
 * value is non-null so a periodic re-check of declared channels covers these channels too.
 */
const declarationOf = (kind: ReservedKind): string => `supatype:${kind}`

const ruleOf = (kind: ReservedKind): string => `${OPERATION[kind]} rule of that ${kind}`

const isAllowedRow = isShape({ allowed: isBoolean })

/** SQLSTATEs that mean the caller may not, or the schema's functions are not there: all a denial, never a retry. */
const DENIED_STATES = new Set(["42501", "42883", "3F000"])

/**
 * Whether the caller (the session `q` runs as) may read the topic or queue `name`. A null or missing
 * verdict is a no. Each question sits in a savepoint, so one refusal does not abort the transaction
 * the others share.
 */
export async function reservedAllowed(q: Queryable, kind: ReservedKind, name: string): Promise<boolean> {
  await q.query("SAVEPOINT reserved_access")
  try {
    const result = await q.query(`SELECT ${kind}s.allowed($1, '${OPERATION[kind]}') AS allowed`, [name])
    await q.query("RELEASE SAVEPOINT reserved_access")
    const [row] = result.rows
    return isAllowedRow(row) && row.allowed
  } catch (err) {
    await q.query("ROLLBACK TO SAVEPOINT reserved_access")
    if (DENIED_STATES.has(sqlState(err))) return false
    throw err
  }
}

/**
 * What a member of a topic or queue channel may do: listen, and nothing else. Only the realtime
 * service sends on it, so a client's broadcast or presence there is refused, the service role's included.
 */
export function reservedGrant(kind: ReservedKind, channel: string, now: number): ChannelGrant {
  const message = `${channel} carries wake-ups from the database only; clients cannot send or track on it`
  return {
    declaration: declarationOf(kind),
    send: refusal("send_denied", message),
    track: refusal("track_denied", message),
    openedAsPrivate: false,
    checkedAt: now,
  }
}

export const reservedRefusals = {
  denied: (kind: ReservedKind, channel: string): string => `not allowed to join ${channel}: the ${ruleOf(kind)} denied it`,
  badName: (kind: ReservedKind, channel: string): string =>
    `${channel} does not name a ${kind}: a ${kind}'s name is lower case letters, digits and _`,
  withdrawn: (kind: ReservedKind, channel: string): string =>
    `access to ${channel} was withdrawn: the ${ruleOf(kind)} no longer admits this user`,
  sharedInstance: (kind: ReservedKind): string => `${kind}s are not available on a shared realtime instance`,
}

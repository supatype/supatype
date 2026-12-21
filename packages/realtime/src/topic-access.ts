import type { Queryable } from "./channel-db.js"
import type { ChannelGrant } from "./channel-access.js"
import { sqlState } from "./drop-log.js"
import { isBoolean, isShape } from "./json.js"
import { refusal } from "./refusal-codes.js"

/**
 * Who may join a topic's wake-up channel. The rule is the topic's own `subscribe` rule, which the
 * engine compiled into `topics.allowed(topic, 'subscribe')`; this runs it as the caller, the way a
 * channel's join rule is run, and holds no copy of it.
 */

/**
 * The `declaration` a topic channel's grant carries. Not a channel declaration (a topic has none),
 * but non-null so a periodic re-check of declared channels covers topic channels too.
 */
export const TOPIC_DECLARATION = "supatype:topic"

const isAllowedRow = isShape({ allowed: isBoolean })

/** SQLSTATEs that mean the caller may not, or the topic's functions are not there: all a denial, never a retry. */
const DENIED_STATES = new Set(["42501", "42883", "3F000"])

/**
 * Whether the caller (the session `q` runs as) may subscribe to `topic`. A null or missing verdict is
 * a no. Each question sits in a savepoint, so one refusal does not abort the transaction the others share.
 */
export async function topicAllowed(q: Queryable, topic: string): Promise<boolean> {
  await q.query("SAVEPOINT topic_access")
  try {
    const result = await q.query("SELECT topics.allowed($1, 'subscribe') AS allowed", [topic])
    await q.query("RELEASE SAVEPOINT topic_access")
    const [row] = result.rows
    return isAllowedRow(row) && row.allowed
  } catch (err) {
    await q.query("ROLLBACK TO SAVEPOINT topic_access")
    if (DENIED_STATES.has(sqlState(err))) return false
    throw err
  }
}

/**
 * What a member of a topic channel may do: listen, and nothing else. Only the realtime service sends
 * on it, so a client's broadcast or presence there is refused, the service role's included.
 */
export function topicGrant(topic: string, now: number): ChannelGrant {
  const message = `${topic} carries wake-ups from the database only; clients cannot send or track on it`
  return {
    declaration: TOPIC_DECLARATION,
    send: refusal("send_denied", message),
    track: refusal("track_denied", message),
    openedAsPrivate: false,
    checkedAt: now,
  }
}

export const topicRefusals = {
  denied: (channel: string): string => `not allowed to join ${channel}: the subscribe rule of that topic denied it`,
  badName: (channel: string): string => `${channel} does not name a topic: a topic's name is lower case letters, digits and _`,
  withdrawn: (channel: string): string => `access to ${channel} was withdrawn: the subscribe rule of that topic no longer admits this user`,
  sharedInstance: "topics are not available on a shared realtime instance",
} as const

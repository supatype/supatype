import type { ChannelDatabase, Queryable } from "../../src/channel-db.js"
import type { JwtClaims } from "../../src/auth.js"
import { isJsonObject } from "../../src/json.js"

/**
 * An in-memory stand-in for the database side of private channels: the four functions of the
 * build contract (14.2), answering for the plan's LotChannel and Lobby examples, as the SQL in
 * the engine's functions do in `private-channels.integration.test.ts`, against a real Postgres.
 *
 * It exists so the server's behaviour (what it asks, how often, and what it does with the answer)
 * can be tested without a database, and so every query is counted: "one database call per join and
 * none per broadcast" is a claim about this object's counters.
 */

export const LOT_ID = "8f14e45f-ceea-467a-9575-8b0e4a1b2c3d"
export const OTHER_LOT_ID = "1679091c-5a88-4faf-b5d3-1b7e6f0a9c11"

const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
const LOT_TOPIC = new RegExp(`^lot:(${UUID})$`)
const LOT_PREFIX = /^lot:[^:]+$/

/** A row of `realtime_channel_access`. */
interface AccessRow {
  channel: string
  pattern: string
  fits: boolean
  param_error: string | null
  can_join: boolean | null
  can_send: boolean | null
  can_track: boolean | null
}

export type ChannelsMode = "open" | "declared"

/** What the fake database does to the next sessions it is asked for. */
export type Fault = Error | null

export class FakeChannelDb implements ChannelDatabase {
  /** Lot id to the users watching it (the `lot_watchers` table). */
  readonly watchers = new Map<string, Set<string>>()
  /** Lot id to the seller (the `lots` table). */
  readonly sellers = new Map<string, string>()
  mode: ChannelsMode = "declared"
  /** When set, every session fails with it, as a pool that cannot reach the database does. */
  fault: Fault = null
  /** The `checks` of LotChannel's send rule, as `realtime_channel_send_checks()` returns it. */
  sendChecks: unknown = {
    type: "all",
    rules: [
      { type: "event", name: "bid" },
      { type: "payload", field: "amount", check: { kind: "number", min: 1 } },
    ],
  }
  /** Sessions opened as a caller: one per join, one per socket per re-check. */
  callerSessions = 0
  /** Sessions opened for the catalog and the database-sent broadcast check. */
  serviceSessions = 0
  /** Every access question asked, with who asked it. */
  readonly accessCalls: Array<{ topic: string; sub: string | undefined; role: string | undefined }> = []
  /** Every statement of every session. */
  queries = 0
  /** When true, a rule that reads `lot_watchers` raises `insufficient_privilege` for the anon role, as it does in Postgres. */
  anonLacksPrivilege = false
  /** When true the four functions do not exist, as on a project pushed by an engine before them. */
  noFunctions = false
  /** Topic name to who may subscribe, as `topics.allowed(topic, 'subscribe')` answers it. A topic not here is not allowed. */
  readonly topicRules = new Map<string, (claims: JwtClaims | null) => boolean>()
  /** When true `topics.allowed` does not exist, as on a project with no topic declared. */
  noTopicFunctions = false
  /** Every `topics.allowed` question asked, with who asked it. */
  readonly topicCalls: Array<{ topic: string; operation: string; role: string | undefined }> = []
  /** Queue name to who may receive, as `queues.allowed(queue, 'receive')` answers it. */
  readonly queueRules = new Map<string, (claims: JwtClaims | null) => boolean>()
  /** When true there is no `queues` schema, as on a project with no queue declared. */
  noQueueFunctions = false
  /** Every `queues.allowed` question asked, with who asked it. */
  readonly queueCalls: Array<{ queue: string; operation: string; role: string | undefined }> = []
  /** When true the functions exist and the project has declared no channel, as after a push of a config with none. */
  nothingDeclared = false

  /**
   * When set, the channel functions (mode, send checks, dependencies, access) raise `insufficient_privilege`
   * for any session whose role is not in the set, as Postgres does for a login holding no EXECUTE.
   * A service session has no role of its own here, which is the NOINHERIT login on Cloud.
   */
  executeGrantedTo: ReadonlySet<string> | null = null

  watch(lot: string, user: string): void {
    const set = this.watchers.get(lot) ?? new Set<string>()
    set.add(user)
    this.watchers.set(lot, set)
  }

  unwatch(lot: string, user: string): void {
    this.watchers.get(lot)?.delete(user)
  }

  async asCaller<T>(claims: JwtClaims, run: (q: Queryable) => Promise<T>): Promise<T> {
    this.callerSessions++
    if (this.fault !== null) throw this.fault
    return run(this.queryable(claims))
  }

  async asService<T>(run: (q: Queryable) => Promise<T>): Promise<T> {
    this.serviceSessions++
    if (this.fault !== null) throw this.fault
    return run(this.queryable(null))
  }

  async asCatalog<T>(run: (q: Queryable) => Promise<T>): Promise<T> {
    this.serviceSessions++
    if (this.fault !== null) throw this.fault
    return run(this.queryable({ role: "authenticated" }))
  }

  private queryable(claims: JwtClaims | null): Queryable {
    return {
      query: async (sql, params) => {
        this.queries++
        if (this.noFunctions) throw Object.assign(new Error("function does not exist"), { code: "42883" })
        return { rows: this.answer(sql, params ?? [], claims) }
      },
    }
  }

  private answer(sql: string, params: readonly unknown[], claims: JwtClaims | null): unknown[] {
    if (sql.includes("SAVEPOINT")) return []
    if (this.executeGrantedTo !== null && /realtime_channel_(mode|send_checks|dependencies|access)/.test(sql)) {
      const role = claims?.role
      if (role === undefined || !this.executeGrantedTo.has(role)) {
        throw Object.assign(new Error("permission denied for function realtime_channel_mode"), { code: "42501" })
      }
    }
    if (sql.includes("topics.allowed")) {
      const topic = String(params[0])
      this.topicCalls.push({ topic, operation: /topics\.allowed\(\$1, '(\w+)'\)/.exec(sql)?.[1] ?? "", role: claims?.role })
      if (this.noTopicFunctions) throw Object.assign(new Error("function topics.allowed does not exist"), { code: "42883" })
      return [{ allowed: this.topicRules.get(topic)?.(claims) === true }]
    }
    if (sql.includes("queues.allowed")) {
      const queue = String(params[0])
      this.queueCalls.push({ queue, operation: /queues\.allowed\(\$1, '(\w+)'\)/.exec(sql)?.[1] ?? "", role: claims?.role })
      if (this.noQueueFunctions) throw Object.assign(new Error('schema "queues" does not exist'), { code: "3F000" })
      return [{ allowed: this.queueRules.get(queue)?.(claims) === true }]
    }
    if (sql.includes("realtime_channel_mode")) return [{ mode: this.mode }]
    if (this.nothingDeclared && /realtime_channel_(send_checks|dependencies|access)/.test(sql)) return []
    if (sql.includes("realtime_channel_send_checks")) {
      return [{ channel: "LotChannel", checks: this.sendChecks }, { channel: "Lobby", checks: null }]
    }
    if (sql.includes("realtime_channel_dependencies")) {
      return [
        { channel: "LotChannel", table_schema: "public", table_name: "lot_watchers" },
        { channel: "LotChannel", table_schema: "public", table_name: "lots" },
      ]
    }
    if (sql.includes("realtime_channel_access")) {
      const topic = String(params[0])
      this.accessCalls.push({ topic, sub: claims?.sub, role: claims?.role })
      return this.access(topic, claims)
    }
    throw new Error(`the fake database was asked something it does not know: ${sql}`)
  }

  private access(topic: string, claims: JwtClaims | null): AccessRow[] {
    if (topic === "lobby") {
      const signedIn = claims?.role === "authenticated"
      return [{ channel: "Lobby", pattern: "lobby", fits: true, param_error: null, can_join: signedIn, can_send: signedIn, can_track: signedIn }]
    }
    if (topic === "announce") {
      // A declaration with a join rule and no send or track rule: only the service role may use those.
      const signedIn = claims?.role === "authenticated"
      return [{ channel: "Announcements", pattern: "announce", fits: true, param_error: null, can_join: signedIn, can_send: null, can_track: null }]
    }
    const match = LOT_TOPIC.exec(topic)
    if (match === null) {
      return LOT_PREFIX.test(topic)
        ? [{ channel: "LotChannel", pattern: "lot:{id}", fits: false, param_error: "id must be a UUID", can_join: false, can_send: false, can_track: false }]
        : []
    }
    return [this.lotRow(match[1] ?? "", claims)]
  }

  private lotRow(lot: string, claims: JwtClaims | null): AccessRow {
    if (this.anonLacksPrivilege && claims?.role === "anon") {
      throw Object.assign(new Error("permission denied for table lot_watchers"), { code: "42501" })
    }
    const user = claims?.sub
    const metadata = claims?.["app_metadata"]
    const auctioneer = isJsonObject(metadata) && metadata["role"] === "auctioneer"
    const watching = user !== undefined && this.watchers.get(lot)?.has(user) === true
    const selling = user !== undefined && this.sellers.get(lot) === user
    return {
      channel: "LotChannel",
      pattern: "lot:{id}",
      fits: true,
      param_error: null,
      can_join: watching || auctioneer,
      can_send: selling || auctioneer,
      can_track: watching,
    }
  }
}

/**
 * A database that has been pushed with no channel declared and the open mode: what the suites that
 * predate private channels run on. It is not a database before its first push, which has no functions
 * and is held to "declared".
 */
export function undeclaredChannels(): FakeChannelDb {
  const db = new FakeChannelDb()
  db.mode = "open"
  db.nothingDeclared = true
  return db
}

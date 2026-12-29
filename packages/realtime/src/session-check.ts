import type { JwtClaims } from "./auth.js"
import { errorCode } from "./db-retry.js"

/** The close reason, beside 4401, for a socket whose session was ended. The client reads it. */
export const SESSION_ENDED_REASON = "session ended"

/** How often the sessions of open sockets are checked, unless `REALTIME_SESSION_CHECK_S` says. */
export const DEFAULT_SESSION_CHECK_SECONDS = 10

/** How long one question to the database may take before it counts as unanswered. */
export const SESSION_QUERY_TIMEOUT_MS = 5_000

/** The longest delay a timer holds; a longer one would fire at once. */
const MAX_TIMER_MS = 2 ** 31 - 1

/** A missing schema or function, or no right to use it: a server too old, or a grant not made. */
const UNAVAILABLE_CODES: ReadonlySet<string> = new Set(["3F000", "42883", "42501"])

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NIL_UUID = "00000000-0000-0000-0000-000000000000"

/** Where the auth server's sessions are asked about: `auth.live_sessions`. */
export interface SessionSource {
  /** The ids among `ids` whose session still exists and has not run out. */
  liveSessions(ids: string[]): Promise<ReadonlySet<string>>
  /** Whether {@link liveSessions} can be called at all. Never raises a database error for "no". */
  canAskSessions(): Promise<boolean>
}

/**
 * The session a token belongs to, or null when there is none to check: the anon and service-role
 * keys name no session, the auth server reads the nil UUID as none, and it refuses a claim that is
 * not a UUID, so no session of its could ever be found by one.
 */
export function sessionIdOf(claims: JwtClaims | null): string | null {
  const id = claims?.["session_id"]
  if (typeof id !== "string" || id === NIL_UUID || !UUID.test(id)) return null
  return id.toLowerCase()
}

interface Watched {
  /** What to do when the session is gone: close the socket, or end the stream. */
  ended: () => void
  sessionId: string | null
}

type Problem = "unavailable" | "unanswered"

/**
 * Notices a sign-out, a revoked session or a deleted user while a socket is open.
 *
 * A token is verified when it arrives and stays valid until `exp`, whatever happens to its session.
 * So the sessions held are asked about on a timer, in one query, and again when a token arrives.
 * When the database cannot answer, every socket is kept: the token's own expiry still closes it.
 */
export class SessionCheck {
  private readonly watched = new Map<string, Watched>()
  private timer: ReturnType<typeof setInterval> | null = null
  private sweeping = false
  private problem: Problem | null = null

  constructor(
    private readonly source: SessionSource,
    private readonly intervalMs: number,
    private readonly log: (message: string) => void,
  ) {}

  start(): void {
    this.timer = setInterval(() => void this.sweep(), Math.min(this.intervalMs, MAX_TIMER_MS))
    this.timer.unref()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
    this.watched.clear()
  }

  /** Register a socket or stream, with what to do when the session of its token ends. */
  add(id: string, ended: () => void): void {
    this.watched.set(id, { ended, sessionId: null })
  }

  /** Check `claims`' session for `id` from now on, in place of any earlier one. */
  watch(id: string, claims: JwtClaims): void {
    const entry = this.watched.get(id)
    if (entry !== undefined) entry.sessionId = sessionIdOf(claims)
  }

  remove(id: string): void {
    this.watched.delete(id)
  }

  /** False only when the database says the session of `claims` has ended. */
  async admits(claims: JwtClaims): Promise<boolean> {
    const id = sessionIdOf(claims)
    if (id === null) return true
    const live = await this.ask([id])
    return live === null || live.has(id)
  }

  /** Ask about every session held, once, and end those that are gone. */
  async sweep(): Promise<void> {
    // A slow database must not have one sweep on top of another.
    if (this.sweeping) return
    const asked = new Set<string>()
    for (const { sessionId } of this.watched.values()) if (sessionId !== null) asked.add(sessionId)
    if (asked.size === 0) return
    this.sweeping = true
    try {
      const live = await this.ask([...asked])
      if (live !== null) this.endGone(asked, live)
    } finally {
      this.sweeping = false
    }
  }

  /** Judged by the session held now: one taken on while the query ran was not asked about. */
  private endGone(asked: ReadonlySet<string>, live: ReadonlySet<string>): void {
    for (const [id, { sessionId, ended }] of this.watched) {
      if (sessionId === null || !asked.has(sessionId) || live.has(sessionId)) continue
      this.watched.delete(id)
      ended()
    }
  }

  /** The live ids among `ids`, or null when the database cannot say. */
  private async ask(ids: string[]): Promise<ReadonlySet<string> | null> {
    try {
      // While it cannot be called, look before calling: a failed call is an error in the database's
      // log, and this runs every few seconds.
      if (this.problem === "unavailable" && !(await inTime(this.source.canAskSessions()))) return null
      const live = await inTime(this.source.liveSessions(ids))
      this.answered()
      return live
    } catch (err) {
      this.failed(err)
      return null
    }
  }

  private answered(): void {
    if (this.problem !== null) this.log("sessions are being checked again")
    this.problem = null
  }

  /** Logged when the kind of trouble changes, not once per question. */
  private failed(err: unknown): void {
    const problem: Problem = UNAVAILABLE_CODES.has(errorCode(err) ?? "") ? "unavailable" : "unanswered"
    if (problem === this.problem) return
    this.problem = problem
    const reason = err instanceof Error ? err.message : String(err)
    this.log(
      problem === "unavailable"
        ? `sign-out does not reach open sockets: auth.live_sessions cannot be called (${reason}). ` +
            "It needs a newer server, and USAGE on schema auth for realtime's database login"
        : `sessions could not be checked, so open sockets are kept: ${reason}`,
    )
  }
}

/** `work`, or a failure once it has taken longer than a session question may. */
function inTime<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the database did not answer in time")), SESSION_QUERY_TIMEOUT_MS)
    timer.unref()
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

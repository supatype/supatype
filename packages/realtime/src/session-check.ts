import type { JwtClaims } from "./auth.js"
import { errorCode } from "./db-retry.js"

/** The close reason, beside 4401, for a socket whose session was ended. The client reads it. */
export const SESSION_ENDED_REASON = "session ended"

/** How often the sessions of open sockets are checked, unless `REALTIME_SESSION_CHECK_S` says. */
export const DEFAULT_SESSION_CHECK_SECONDS = 10

/** How long one question to the database may take before it counts as unanswered. */
export const SESSION_QUERY_TIMEOUT_MS = 5_000

/** When the database itself gives up on the question, a lock included: before we stop waiting. */
export const SESSION_STATEMENT_TIMEOUT_MS = 4_000

/** The code on the first frame of a socket whose token was not taken because its session ended. */
export const SESSION_ENDED_CODE = "session_ended" as const

/** At most one line in this long about refused tokens. */
const REFUSAL_LOG_MS = 60_000

/** The longest wait before a refused call is tried again. */
const MAX_BACKOFF_MS = 5 * 60_000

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

/** "refused": the function is there and granted by the catalog's account, and the call still fails. */
type Problem = "unavailable" | "refused" | "unanswered"

const PROBLEMS: Readonly<Record<Problem, (reason: string) => string>> = {
  unavailable: (reason) =>
    `sign-out does not reach open sockets: auth.live_sessions cannot be called (${reason}). ` +
    "It needs a newer server, and USAGE on schema auth for realtime's database login",
  refused: (reason) =>
    `sign-out does not reach open sockets: auth.live_sessions is refused though it is there: ${reason}. ` +
    "It is tried again less often",
  unanswered: (reason) => `sessions could not be checked, so open sockets are kept: ${reason}`,
}

/** `looked`: the catalog had just said the function can be called. */
function problemOf(err: unknown, looked: boolean): Problem {
  const code = errorCode(err) ?? ""
  if (!UNAVAILABLE_CODES.has(code)) return "unanswered"
  return looked && code === "42501" ? "refused" : "unavailable"
}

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
  /** Nothing is asked before this, while a refused call is backing off. */
  private retryAt = 0
  private backoffMs = 0
  private refusalLoggedAt = Number.NEGATIVE_INFINITY
  private refusalsUnlogged = 0
  /** Sessions of arriving tokens, waiting to be asked about together. */
  private readonly arriving = new Set<string>()
  private nextAnswer: Promise<ReadonlySet<string> | null> | null = null
  private lastAnswer: Promise<unknown> = Promise.resolve()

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
    const live = await this.askWithOthers(id)
    const admitted = live === null || live.has(id)
    if (!admitted) this.noteRefused(id)
    return admitted
  }

  /**
   * One question at a time for arriving tokens: those that arrive while it is out share the next.
   * A crowd reconnecting then holds one database connection, not all those that row checks need.
   */
  private askWithOthers(id: string): Promise<ReadonlySet<string> | null> {
    this.arriving.add(id)
    this.nextAnswer ??= this.lastAnswer.then(() => {
      const ids = [...this.arriving]
      this.arriving.clear()
      this.nextAnswer = null
      return this.ask(ids)
    })
    this.lastAnswer = this.nextAnswer
    return this.nextAnswer
  }

  /** So that an owner who signs their own tokens can see why one is not taken. */
  private noteRefused(sessionId: string): void {
    if (Date.now() - this.refusalLoggedAt < REFUSAL_LOG_MS) {
      this.refusalsUnlogged++
      return
    }
    const others = this.refusalsUnlogged === 0 ? "" : ` (and ${this.refusalsUnlogged} more since the last such line)`
    this.log(
      `a token was refused: the auth server has no live session ${sessionId.slice(0, 8)}...${others}. ` +
        "It was signed out, or you signed the token with a session_id of your own: leave session_id out",
    )
    this.refusalLoggedAt = Date.now()
    this.refusalsUnlogged = 0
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
    if (Date.now() < this.retryAt) return null
    // While it cannot be called, look before calling: a failed call is an error in the database's
    // log, and this runs every few seconds.
    const looked = this.problem === "unavailable" || this.problem === "refused"
    try {
      if (looked && !(await inTime(this.source.canAskSessions()))) return null
      const live = await inTime(this.source.liveSessions(ids))
      this.answered()
      return live
    } catch (err) {
      this.failed(err, looked)
      return null
    }
  }

  private answered(): void {
    if (this.problem !== null) this.log("sessions are being checked again")
    this.problem = null
    this.retryAt = 0
    this.backoffMs = 0
  }

  /** Logged when the kind of trouble changes, not once per question. */
  private failed(err: unknown, looked: boolean): void {
    const problem = problemOf(err, looked)
    if (problem === "refused") this.backOff()
    if (problem === this.problem) return
    this.problem = problem
    this.log(PROBLEMS[problem](err instanceof Error ? err.message : String(err)))
  }

  private backOff(): void {
    this.backoffMs = Math.min(Math.max(this.backoffMs, this.intervalMs) * 2, MAX_BACKOFF_MS)
    this.retryAt = Date.now() + this.backoffMs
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

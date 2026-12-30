/** When a session refresh is tried again, what ends a session, and who may refresh at once. */

import { parseRetryAfter } from "./fetch-with-retry.js"

const FIRST_WAIT_MS = 1_000
const LONGEST_WAIT_MS = 30_000
/** The same for a 4xx that refuses nothing: a billing limit or a missing route does not pass in seconds. */
const LONGEST_REJECTED_WAIT_MS = 10 * 60_000
/** The most a `Retry-After` is followed. A longer one is asked about again after this. */
const LONGEST_RETRY_AFTER_MS = 60 * 60_000
/** Waits are stretched by up to this fraction, so clients cut off together do not return together. */
const JITTER = 0.2

/** The refresh is this far ahead of the token's expiry, where the token lives long enough. */
const LEAD_MS = 60_000
/** A token still in date is not refreshed sooner than this. */
const SHORTEST_TIMER_MS = 1_000
/** The longest delay a timer holds; a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1

/** How long to wait for another tab's refresh before going ahead without the lock. */
const LOCK_WAIT_MS = 10_000

/** 4xx answers that say "not now" rather than "no": a timeout, a concurrent refresh, a rate limit. */
const TRY_AGAIN_STATUSES: ReadonlySet<number> = new Set([408, 409, 429])

/**
 * The codes with which the auth server ends a session at a refresh (supatype/server
 * `tokens/service.go` and `token_refresh.go`). `invalid_client` is a session bound to another OAuth
 * client, and `invalid_grant` is what older servers said.
 */
const REFUSAL_CODES: ReadonlySet<string> = new Set([
  "refresh_token_not_found",
  "refresh_token_already_used",
  "session_not_found",
  "session_expired",
  "user_banned",
  "validation_failed",
  "invalid_client",
  "invalid_grant",
])

const textOf = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined)

/**
 * Whether this error answer to a refresh is the auth server ending the session. A gateway, a proxy
 * or a billing limit in front of it also answers 4xx, and says nothing about the session.
 */
export function isDefiniteRefusal(status: number, body: Record<string, unknown>): boolean {
  if (status < 400 || status >= 500 || TRY_AGAIN_STATUSES.has(status)) return false
  const code = textOf(body["error_code"]) ?? textOf(body["code"]) ?? textOf(body["error"])
  if (code !== undefined) return REFUSAL_CODES.has(code)
  // A server older than error codes: a 400 in one of its own two shapes.
  if (status !== 400) return false
  return textOf(body["error_description"]) !== undefined || (body["code"] === 400 && textOf(body["msg"]) !== undefined)
}

/** The longest the doubling wait grows to after an answer with `status` that refused nothing. */
export function longestWaitMs(status: number): number {
  const rejected = status >= 400 && status < 500 && !TRY_AGAIN_STATUSES.has(status)
  return rejected ? LONGEST_REJECTED_WAIT_MS : LONGEST_WAIT_MS
}

/** What a `Retry-After` header asks for, in milliseconds. Zero when it asks for nothing readable. */
export function retryAfterMs(response: Response): number {
  const seconds = parseRetryAfter(response.headers.get("Retry-After"))
  if (seconds === undefined || Number.isNaN(seconds)) return 0
  return Math.min(seconds * 1000, LONGEST_RETRY_AFTER_MS)
}

/** How long to wait before refreshing a token that has `remainingMs` left. */
export function timerDelayMs(remainingMs: number): number {
  if (remainingMs <= 0) return 0
  return Math.max(remainingMs - LEAD_MS, remainingMs / 2, SHORTEST_TIMER_MS)
}

/** A timer that can be called off, for any delay, however long. */
export interface ScheduledTask {
  cancel(): void
}

/**
 * Run `fire` at `atMs`, reaching a distant time in steps, as realtime's `token-expiry.ts` does. A
 * step that leaves no less to wait means the clock was set back, and the wait is over.
 */
export function scheduleAt(atMs: number, fire: () => void): ScheduledTask {
  let timer: ReturnType<typeof setTimeout>
  const wait = (): void => {
    const left = atMs - Date.now()
    timer = setTimeout(
      () => {
        const rest = atMs - Date.now()
        if (rest > 0 && rest < left) wait()
        else fire()
      },
      Math.max(0, Math.min(left, MAX_TIMER_MS)),
    )
    // Avoid keeping a Node process alive for this timer. A browser's timer is a number: nothing to do.
    if (typeof timer === "object" && "unref" in timer) timer.unref()
  }
  wait()
  return { cancel: () => clearTimeout(timer) }
}

/** The wait after failed refreshes: doubling from a second to half a minute, with jitter. */
export class RefreshBackoff {
  private stepMs = 0
  private until = 0
  private waitMs = 0

  /** More left to wait than was set means the clock was set back, and the wait is over. */
  get waiting(): boolean {
    const left = this.until - Date.now()
    return left > 0 && left <= this.waitMs
  }

  /** Count a failure, and return how long to wait: never less than `atLeastMs`. */
  failed(atLeastMs: number, longestMs = LONGEST_WAIT_MS): number {
    this.stepMs = Math.min(Math.max(this.stepMs * 2, FIRST_WAIT_MS), longestMs)
    const wait = Math.max(this.stepMs, atLeastMs) * (1 + Math.random() * JITTER)
    this.waitMs = wait
    this.until = Date.now() + wait
    return wait
  }

  reset(): void {
    this.stepMs = 0
    this.until = 0
  }
}

/**
 * Run `work` while no other tab of this origin runs the same, where the browser has Web Locks. A
 * lock that is refused, or held too long, does not stop the work: it runs without one, and the auth
 * server answers two refreshes of one token with the same new one.
 */
export async function withTabLock<T>(name: string, work: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : (navigator as { locks?: LockManager }).locks
  if (locks === undefined) return work()
  const giveUp = new AbortController()
  const timer = setTimeout(() => giveUp.abort(), LOCK_WAIT_MS)
  let started = false
  try {
    return await locks.request(name, { signal: giveUp.signal }, () => {
      started = true
      clearTimeout(timer)
      return work()
    })
  } catch (err) {
    if (started) throw err
    return work()
  } finally {
    clearTimeout(timer)
  }
}

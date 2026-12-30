/** When a session refresh is tried again, and who may try it. */

import { parseRetryAfter } from "./fetch-with-retry.js"

const FIRST_WAIT_MS = 1_000
const LONGEST_WAIT_MS = 30_000

/** The refresh is this far ahead of the token's expiry, where the token lives long enough. */
const LEAD_MS = 60_000
/** The timer never fires sooner, so a clock that reads every token as old does not spin. */
const SHORTEST_TIMER_MS = 1_000

/** 4xx answers that say "not now" rather than "no": a timeout, a concurrent refresh, a rate limit. */
const TRY_AGAIN_STATUSES: ReadonlySet<number> = new Set([408, 409, 429])

/** Whether the auth server has refused the refresh token, so the session is over. */
export function isDefiniteRefusal(status: number): boolean {
  return status >= 400 && status < 500 && !TRY_AGAIN_STATUSES.has(status)
}

/** What a `Retry-After` header asks for, in milliseconds. Zero when it asks for nothing readable. */
export function retryAfterMs(response: Response): number {
  const seconds = parseRetryAfter(response.headers.get("Retry-After"))
  return seconds === undefined || Number.isNaN(seconds) ? 0 : seconds * 1000
}

/** How long to wait before refreshing a token that has `remainingMs` left. */
export function timerDelayMs(remainingMs: number): number {
  if (remainingMs <= 0) return 0
  return Math.max(remainingMs - LEAD_MS, remainingMs / 2, SHORTEST_TIMER_MS)
}

/** The wait after failed refreshes: doubling from a second to half a minute. */
export class RefreshBackoff {
  private stepMs = 0
  private until = 0

  get waiting(): boolean {
    return Date.now() < this.until
  }

  /** Count a failure, and return how long to wait: the longer of our step and `atLeastMs`. */
  failed(atLeastMs: number): number {
    this.stepMs = Math.min(Math.max(this.stepMs * 2, FIRST_WAIT_MS), LONGEST_WAIT_MS)
    const wait = Math.max(this.stepMs, atLeastMs)
    this.until = Date.now() + wait
    return wait
  }

  reset(): void {
    this.stepMs = 0
    this.until = 0
  }
}

/**
 * Run `work` while no other tab of this origin runs the same, where the browser has Web Locks.
 * Elsewhere it runs at once: one client still sends one refresh at a time.
 */
export async function withTabLock<T>(name: string, work: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : (navigator as { locks?: LockManager }).locks
  return locks === undefined ? work() : await locks.request(name, work)
}

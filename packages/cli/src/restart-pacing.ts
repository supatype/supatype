/**
 * How long to wait before a command that asked to be started again is.
 *
 * Saving a function restarts its worker, and that must feel immediate, so the first few requests are
 * met at once. A function that asks each time it is loaded would otherwise be restarted for ever as
 * fast as Deno starts, so past those each wait is twice the last. The longest is short, since the
 * next start may be the one that has the fix. The server paces its worker the same way
 * (internal/deno/pacing.go).
 */

/** Requests met at once, when they come soon after each other. */
const FREE_RESTARTS = 3
/** A run that lasted this long was working: what it asks is a new save, not a loop. */
const SETTLED_AFTER_MS = 5_000
const FIRST_WAIT_MS = 1_000
const LONGEST_WAIT_MS = 5_000

/** Given how long the run that asked had lasted, how long to wait before the next, in milliseconds. */
export function restartPacing(): (ranForMs: number) => number {
  let soon = 0
  return (ranForMs) => {
    soon = ranForMs >= SETTLED_AFTER_MS ? 1 : soon + 1
    if (soon <= FREE_RESTARTS) return 0
    return Math.min(FIRST_WAIT_MS * 2 ** (soon - FREE_RESTARTS - 1), LONGEST_WAIT_MS)
  }
}

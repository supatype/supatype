/**
 * Which copy of a function takes a call, and when the function needs another. A copy is one isolate,
 * which runs one piece of code at a time, so a function that computes needs a copy for each CPU core it
 * is to use, while one copy serves any number of calls that only wait.
 *
 * So calls in flight do not make a copy busy. What does is having calls and spending most of its time
 * computing, by its own CPU clock, or answering nothing. How long it takes to answer a ping is not
 * enough: Deno often takes a ping between two calls, however many calls wait.
 */

/**
 * A copy that spends more than this share of its time computing is busy. Measured: 0 to 0.15 with 64
 * calls that only wait, and 0.99, or 0.82 on a crowded machine, with more work than one copy can do.
 */
export const BUSY_SHARE = 0.7
/** A copy that has answered nothing for this long may be in a loop that never ends, so calls go to the others. */
export const STUCK_MS = 500

/** What choosing needs to know of a copy. */
export interface Copy {
  /** Whether the function has loaded in it. */
  readonly isReady: boolean
  /** Calls it has not finished, bodies still streaming included. */
  readonly inflight: number
  /** How long it has answered nothing, as of `now`. */
  silentMs(now: number): number
  /** The share of the last moments it spent computing, from 0 to 1. */
  cpuShare(now: number): number
}

/** Whether the copy needs a core of its own. */
export const isBusy = (copy: Copy, now: number): boolean => copy.inflight > 0 && copy.cpuShare(now) > BUSY_SHARE

/**
 * The order copies are chosen in: getting through their calls, stuck, still loading. A loading copy comes
 * last: on a crowded machine loading takes seconds, and one that looks stuck may only have much to do.
 */
function rank(copy: Copy, now: number): number {
  if (!copy.isReady) return 2
  return copy.silentMs(now) > STUCK_MS ? 1 : 0
}

/**
 * The copy to give a call to: the best rank, then the fewest calls in flight, then the oldest, so that
 * the newer copies fall idle when one is enough. Not the CPU share, which is a moment old: a burst of
 * calls would all go to the copy that was last seen free. Undefined when there is none.
 */
export function chooseCopy<T extends Copy>(copies: readonly T[], now: number): T | undefined {
  const order = (a: T, b: T): number => rank(a, now) - rank(b, now) || a.inflight - b.inflight
  return [...copies].sort(order)[0]
}

/** Whether there are copies and every one is busy. Not while one is loading: it may be enough. */
export function allBusy(copies: readonly Copy[], now: number): boolean {
  return copies.length > 0 && copies.every((copy) => copy.isReady && isBusy(copy, now))
}

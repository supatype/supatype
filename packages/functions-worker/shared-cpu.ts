/**
 * Whose CPU it was. An isolate reports the CPU of its one thread, which every call in it shares, so
 * a total says nothing about any single call. This says when one of them must have used the limit:
 * the CPU spent since the oldest open call began was shared by the calls open in that time, so once it
 * reaches the limit times their number, at least one used the whole limit itself.
 *
 * One call alone is therefore stopped at the limit. The number that counts is capped at
 * MAX_SHARERS, so a loop beside many waiting calls is still stopped. Work a call leaves running after
 * its answer cannot be told from the work of the calls that follow it, and counts against them.
 */

/** The most calls whose limits add up: with 2 s a call, no isolate runs past 10 s of CPU for the calls in it. */
export const MAX_SHARERS = 5

interface OpenCall {
  /** The isolate's CPU at the last report before the call began. */
  readonly startMs: number
}

export class SharedCpu {
  /** In the order they began, so the first is the oldest. */
  private readonly open = new Set<OpenCall>()
  /** The CPU by which each of the last few calls had ended; Infinity until the report after its end. */
  private ended: number[] = []
  private reportedMs = 0

  /** Counts a call in; the function it returns counts it out. */
  begin(): () => void {
    const call: OpenCall = { startMs: this.reportedMs }
    this.open.add(call)
    return () => {
      if (this.open.delete(call)) this.ended = [...this.ended, Infinity].slice(-MAX_SHARERS)
    }
  }

  /** The isolate reported its CPU. */
  report(cpuMs: number): void {
    this.reportedMs = cpuMs
    this.ended = this.ended.map((endMs) => Math.min(endMs, cpuMs))
  }

  /** Whether some call must have used `limitMs` itself, now that the isolate has used `cpuMs`. */
  overspent(cpuMs: number, limitMs: number): boolean {
    const [oldest] = this.open
    if (oldest === undefined) return false
    const endedSince = this.ended.filter((endMs) => endMs > oldest.startMs).length
    return cpuMs - oldest.startMs >= limitMs * Math.min(MAX_SHARERS, this.open.size + endedSince)
  }
}

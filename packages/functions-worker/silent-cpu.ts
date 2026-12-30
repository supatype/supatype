import process from "node:process"

/** CPU this process has used in all, every isolate in it included, in milliseconds. */
function processCpuMs(): number {
  const { user, system } = process.cpuUsage()
  return (user + system) / 1000
}

/**
 * The CPU of isolates that answer nothing. An isolate in a loop reports no CPU, so its silence is all
 * there is to go by, and on a busy worker much of that silence is waiting for a core. The process's
 * own CPU says how much was really used: what no isolate reported is the most the silent ones had.
 */
export class SilentCpu {
  private seenMs: number

  constructor(private readonly readMs = processCpuMs) {
    this.seenMs = readMs()
  }

  /**
   * What each of `silent` isolates may have used since the last look, when the others reported
   * `reportedMs`. Isolates that wait for the same cores get even shares of them. Infinity when the
   * process's CPU cannot be read: silence is then charged whole.
   */
  share(reportedMs: number, silent: number): number {
    const nowMs = this.readMs()
    const usedMs = nowMs - this.seenMs
    this.seenMs = nowMs
    if (!(nowMs > 0)) return Infinity
    return Math.max(0, usedMs - reportedMs) / Math.max(1, silent)
  }
}

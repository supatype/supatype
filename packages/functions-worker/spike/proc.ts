// Linux /proc readers the spike uses to measure memory and per-thread CPU.

/** Resident set size of this process, MB. */
export function rssMb(): number {
  const status = Deno.readTextFileSync("/proc/self/status")
  const kb = Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? "0")
  return kb / 1024
}

/** The kernel thread id of the calling thread (works inside a Worker). */
export function currentTid(): number {
  const link = Deno.readLinkSync("/proc/thread-self")
  return Number(link.split("/").pop())
}

const CLK_TCK = 100

/** utime + stime of one thread of this process, in ms; NaN once the thread has gone. */
export function threadCpuMs(tid: number): number {
  let stat: string
  try {
    stat = Deno.readTextFileSync(`/proc/self/task/${tid}/stat`)
  } catch {
    return NaN
  }
  // Fields after the parenthesised comm: state is field 3, utime 14, stime 15.
  const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ")
  return ((Number(rest[11]) + Number(rest[12])) * 1000) / CLK_TCK
}

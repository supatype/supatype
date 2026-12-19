/**
 * Leaves nothing of a config evaluation running. The config is the repo's code: it can start a process
 * (through `process.getBuiltinModule`, `eval` or `new Function`, which the import scan cannot see) that
 * outlives the evaluation and writes to what the Job prints. So when the evaluation ends, its whole
 * process group is killed, and in the image, where this program is the Job's init (pid 1) and every
 * other process was started by the config, anything still alive is killed too, even one that left the
 * group with `setsid`. The answer is printed only after this returns.
 *
 * Outside that image (a developer's machine, a test run) only the group is killed: a process that
 * made its own session is not found there. On Windows there are no process groups, so none of this runs.
 */
import { readdirSync, readFileSync } from "node:fs"

const MAX_SWEEPS = 20
const SWEEP_PAUSE_MS = 25

/** Kills the process group `pid` leads (the evaluation was spawned detached, so it leads its own). */
export function killProcessGroup(pid: number | undefined): void {
  if (pid === undefined || process.platform === "win32") return
  try {
    process.kill(-pid, "SIGKILL")
  } catch {
    // The group is already gone.
  }
}

/** The pids in /proc that are alive and are not this process: a zombie cannot write, so it does not count. */
function livingOthers(): number[] {
  return readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name) && Number(name) !== process.pid)
    .filter((name) => {
      try {
        return !/^\d+ \(.*\) Z/s.test(readFileSync(`/proc/${name}/stat`, "utf8"))
      } catch {
        return false
      }
    })
    .map(Number)
}

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** In the image (this process is pid 1 on Linux), kills every other process, repeating until none is left to fork more. */
export function killEveryOtherProcess(): void {
  if (process.platform !== "linux" || process.pid !== 1) return
  for (let sweep = 0; sweep < MAX_SWEEPS; sweep++) {
    const others = livingOthers()
    if (others.length === 0) return
    for (const pid of others) {
      try {
        process.kill(pid, "SIGKILL")
      } catch {
        // Gone already.
      }
    }
    pause(SWEEP_PAUSE_MS)
  }
}

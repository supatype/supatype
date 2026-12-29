import { randomBytes } from "node:crypto"
import { type ChildProcess, spawn, type StdioOptions } from "node:child_process"
import type { Readable } from "node:stream"
import { endTreeOnExit, endTreeRemains, signalTree, stopTree, treeSpawnOptions } from "./process-tree.js"
import { restartPacing } from "./restart-pacing.js"
import { STOP_SIGNALS } from "./stop-signals.js"

/** 130 is how Deno and POSIX shells exit on SIGINT, 0xC000013A how a Windows console process does. */
const CTRL_C_EXIT_CODES = new Set([130, 0xc000013a])

/** Whether a child that exited with `code` or `signal` was stopped rather than failed. */
function stoppedByCtrlC(code: number | null, signal: NodeJS.Signals | null): boolean {
  if (signal !== null) return STOP_SIGNALS.includes(signal)
  return code !== null && CTRL_C_EXIT_CODES.has(code)
}

interface ChildExit {
  code: number | null
  signal: NodeJS.Signals | null
}

/** How `child` exited; rejects when it could not start. */
function exitOf(child: ChildProcess): Promise<ChildExit> {
  return new Promise((resolveExit, rejectExit) => {
    child.once("error", rejectExit)
    child.once("exit", (code, signal) => resolveExit({ code, signal }))
  })
}

/**
 * Resolves once `stdout` has ended, with whether `wanted` was a whole line of it, passing all of it on
 * to this terminal. `seen` is called as soon as that line arrives.
 */
function passOn(stdout: Readable, wanted: string, seen: () => void): Promise<boolean> {
  return new Promise((resolveEnd) => {
    let unfinished = ""
    let found = false
    stdout.on("data", (chunk: Buffer) => {
      process.stdout.write(chunk)
      if (found) return
      const lines = (unfinished + chunk.toString("latin1")).split("\n")
      // A line can be of any length, and one already longer than the wanted one is not it.
      unfinished = (lines.pop() ?? "").slice(0, wanted.length + 1)
      found = lines.includes(wanted)
      if (found) seen()
    })
    stdout.once("close", () => resolveEnd(found))
  })
}

/** One run of the command, and whether its output asked for another, known once that has ended. */
interface Run {
  child: ChildProcess
  startedAt: number
  restartAsked: Promise<boolean>
}

function startRun(command: string, args: string[], opts: RunOptions): Run {
  const { restartOn, cwd } = opts
  // Of this run alone, so that nothing but the command it was given to can ask.
  const token = randomBytes(16).toString("hex")
  const env = restartOn === undefined ? opts.env : { ...opts.env, [restartOn.tokenEnv]: token }
  const stdio: StdioOptions = restartOn === undefined ? "inherit" : ["inherit", "pipe", "inherit"]
  const child = spawn(command, args, { cwd, env, stdio, ...treeSpawnOptions() })
  const startedAt = Date.now()
  endTreeOnExit(child)
  if (child.stdout === null || restartOn === undefined) return { child, startedAt, restartAsked: Promise.resolve(false) }
  const kill = (): void => {
    if (child.pid !== undefined) void signalTree(child.pid, "SIGKILL")
  }
  return { child, startedAt, restartAsked: passOn(child.stdout, `${restartOn.request} ${token}`, kill) }
}

/**
 * How a command asks to be ended and started again: it prints a line made of `request`, a space and
 * the value it was given in `tokenEnv`, which is a new one for every run.
 */
export interface RestartOn {
  request: string
  tokenEnv: string
}

/** What the command runs with. */
export interface RunOptions {
  cwd: string
  env: NodeJS.ProcessEnv
  /** Absent, the command is never started again. */
  restartOn?: RestartOn
}

/** Whether a stop was asked for, and the ending of the tree it began. */
interface Stopping {
  /** Settles once `run`, and what it left running, has ended. */
  ended(run: Run): Promise<void>
  /** Waits `ms`, or until a stop is asked for. */
  pause(ms: number): Promise<void>
  asked(): boolean
  /** Stops listening. */
  release(): void
}

/** Passes a stop signal on to the run `current` names. */
function listenForStop(current: () => Run): Stopping {
  let stopped: Promise<void> | null = null
  let wake = (): void => undefined
  // The signal heard is passed on. In a process group of its own the command no longer hears the
  // terminal's Ctrl+C, and Deno exits at once on SIGINT where on SIGTERM it lets requests finish.
  const stop = (signal: NodeJS.Signals): void => {
    stopped ??= stopTree(current().child, signal)
    wake()
  }
  for (const signal of STOP_SIGNALS) process.on(signal, stop)
  return {
    ended: async ({ child }) => {
      if (stopped !== null) await stopped
      else if (child.pid !== undefined) await endTreeRemains(child.pid, Date.now())
    },
    pause: (ms) => new Promise((resolve) => {
      const timer = setTimeout(resolve, ms)
      wake = () => {
        clearTimeout(timer)
        resolve()
      }
    }),
    asked: () => stopped !== null,
    release: () => {
      for (const signal of STOP_SIGNALS) process.off(signal, stop)
    },
  }
}

/**
 * Runs `command` with this terminal until it exits, passing on Ctrl+C or a stop request rather than
 * dying first. Files removed on `exit` stay otherwise, since Node never emits it when a signal it
 * has no listener for kills it. Resolves to the exit code, 0 once asked to stop, and rejects when
 * the command cannot start. The listeners go when it settles, so a caller that is done exits
 * straight away: a late Ctrl+C after that would kill it with no `exit`.
 *
 * A stop, a crash, or the command ending on its own ends what it started too. `functions serve`
 * stopped Deno alone, and what Deno had started kept running (0.9.1 release test, FF12).
 *
 * With `restartOn`, a command that asks is started again, unless it was asked to stop.
 */
export async function runUntilStopped(command: string, args: string[], opts: RunOptions): Promise<number> {
  let run = startRun(command, args, opts)
  const stopping = listenForStop(() => run)
  const waitBefore = restartPacing()
  try {
    for (;;) {
      const exit = await exitOf(run.child)
      // Before the output is waited for: what the command left running could be holding it open.
      await stopping.ended(run)
      const restart = await run.restartAsked
      if (restart && !stopping.asked()) await stopping.pause(waitBefore(Date.now() - run.startedAt))
      // On Windows Ctrl+C reaches the child too, which can exit from it before this process hears it.
      if (stopping.asked()) return 0
      if (!restart) return stoppedByCtrlC(exit.code, exit.signal) ? 0 : (exit.code ?? 1)
      run = startRun(command, args, opts)
    }
  } finally {
    stopping.release()
  }
}

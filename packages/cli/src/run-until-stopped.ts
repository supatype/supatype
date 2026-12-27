import { type ChildProcess, spawn, type StdioOptions } from "node:child_process"
import type { Readable } from "node:stream"
import { endTreeOnExit, endTreeRemains, signalTree, stopTree, treeSpawnOptions } from "./process-tree.js"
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
 * Resolves once `stdout` has ended, with whether `text` was in it, passing all of it on to this
 * terminal. `seen` is called as soon as `text` arrives.
 */
function passOn(stdout: Readable, text: string, seen: () => void): Promise<boolean> {
  return new Promise((resolveEnd) => {
    let recent = ""
    let found = false
    stdout.on("data", (chunk: Buffer) => {
      process.stdout.write(chunk)
      if (found) return
      recent += chunk.toString("latin1")
      found = recent.includes(text)
      if (found) seen()
      // The text may arrive in two chunks, so as much of this one as could begin it is kept.
      recent = recent.slice(-text.length)
    })
    stdout.once("close", () => resolveEnd(found))
  })
}

/** One run of the command, and whether its output asked for another, known once that has ended. */
interface Run {
  child: ChildProcess
  restartAsked: Promise<boolean>
}

function startRun(command: string, args: string[], opts: RunOptions): Run {
  const { restartOn, ...spawnOptions } = opts
  const stdio: StdioOptions = restartOn === undefined ? "inherit" : ["inherit", "pipe", "inherit"]
  const child = spawn(command, args, { ...spawnOptions, stdio, ...treeSpawnOptions() })
  endTreeOnExit(child)
  if (child.stdout === null || restartOn === undefined) return { child, restartAsked: Promise.resolve(false) }
  const kill = (): void => {
    if (child.pid !== undefined) void signalTree(child.pid, "SIGKILL")
  }
  return { child, restartAsked: passOn(child.stdout, restartOn, kill) }
}

/** What the command runs with. */
export interface RunOptions {
  cwd: string
  env: NodeJS.ProcessEnv
  /** Text in the command's output that asks for the command to be ended and started again. */
  restartOn?: string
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
 * With `restartOn`, a command that prints it is started again, unless it was asked to stop.
 */
export async function runUntilStopped(command: string, args: string[], opts: RunOptions): Promise<number> {
  let run = startRun(command, args, opts)
  let stopped: Promise<void> | null = null
  // The signal heard is passed on. In a process group of its own the command no longer hears the
  // terminal's Ctrl+C, and Deno exits at once on SIGINT where on SIGTERM it lets requests finish.
  const stop = (signal: NodeJS.Signals): void => {
    stopped ??= stopTree(run.child, signal)
  }
  // Before a run's output is waited for: what the command left running could be holding it open.
  const leftoversEnded = async (): Promise<void> => {
    if (stopped !== null) await stopped
    else if (run.child.pid !== undefined) await endTreeRemains(run.child.pid, Date.now())
  }
  for (const signal of STOP_SIGNALS) process.on(signal, stop)
  try {
    let exit = await exitOf(run.child)
    await leftoversEnded()
    while ((await run.restartAsked) && stopped === null) {
      run = startRun(command, args, opts)
      exit = await exitOf(run.child)
      await leftoversEnded()
    }
    // On Windows Ctrl+C reaches the child too, which can exit from it before this process hears it.
    if (stopped !== null || stoppedByCtrlC(exit.code, exit.signal)) return 0
    return exit.code ?? 1
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, stop)
  }
}

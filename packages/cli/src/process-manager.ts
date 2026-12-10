/**
 * ProcessManager: spawn a child process, write its PID, stream logs with a
 * colored prefix, and restart on crash with exponential backoff.
 */

import { type ChildProcess, spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { unlink } from "node:fs/promises"
import { isAbsolute, join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { enhanceProcessOptions } from "./dev-session.js"
import { errorMessage } from "./error-message.js"
import { endTreeOnExit, stopTree, treeSpawnOptions } from "./process-tree.js"

export interface ProcessOptions {
  /** Human-readable label (used in log prefix and PID filename). */
  label: string
  /** Directory to write {label}.pid to. */
  pidDir: string
  /** ANSI colour prefix string (e.g. "\x1b[36m"). Pass "" for no colour. */
  colour?: string
  /** Working directory for the spawned process. Defaults to process.cwd(). */
  cwd?: string
  /** Environment variables to merge with process.env. */
  env?: Record<string, string>
  /**
   * Which of this CLI's own environment variables the process starts with, all of them unless
   * given. `env` is applied over them either way.
   */
  inheritEnv?: (name: string) => boolean
  /** Initial restart backoff in ms. Doubles each crash up to maxBackoffMs. */
  initialBackoffMs?: number
  /** Maximum restart backoff cap in ms. */
  maxBackoffMs?: number
  /** A crash this soon after the start counts toward {@link FAST_CRASH_LIMIT}. Default 5s. */
  fastCrashMs?: number
  /** A crash-looping process is left stopped once the wait before its next restart reaches this. Default 5 minutes. */
  giveUpWaitMs?: number
  /**
   * Called when the process stops for good: a clean exit (code 0), `finalExitCode`, or crashing as
   * it starts too often. It is not restarted after any of them.
   */
  onStopped?: () => void
  /** A non-zero exit code that means restarting cannot help, so the process is left stopped. */
  finalExitCode?: number
  /** Use shell to spawn (required for pnpm/npm/yarn .cmd shims on Windows). */
  shell?: boolean
  /**
   * When set (TUI mode), receive log lines instead of writing to stdout/stderr. Each is a whole
   * line without its line ending, and a line just received from the other stream is not repeated.
   */
  onLine?: (line: string, stream: "stdout" | "stderr") => void
  /** Return false to drop a line before logging. */
  shouldLogLine?: (line: string) => boolean
  /**
   * Called before the first spawn (e.g. free a stale port). The spawn waits for a returned promise,
   * and goes ahead when it rejects, after reporting why.
   */
  beforeStart?: () => void | Promise<void>
  /** Called before auto-restart after a non-zero exit, and awaited like `beforeStart`. */
  beforeRestart?: () => void | Promise<void>
}

/** The crash-loop supervisor's waits a service's caller may set, ProcessManager's own unless given (a test shortens them). */
export type SupervisionOptions = Pick<ProcessOptions, "initialBackoffMs" | "maxBackoffMs" | "fastCrashMs" | "giveUpWaitMs">

const RESET = "\x1b[0m"

/**
 * Crashes in a row, each soon after its start, after which a process is crash-looping: it is said
 * so once, and its wait keeps doubling past `maxBackoffMs` until it reaches `giveUpWaitMs`.
 */
export const FAST_CRASH_LIMIT = 5

type OutputStream = "stdout" | "stderr"

/** This CLI's environment, narrowed to the names `keep` accepts when it is given. */
function inheritedEnv(keep: ((name: string) => boolean) | undefined): NodeJS.ProcessEnv {
  if (keep === undefined) return process.env
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => keep(name)))
}

/**
 * Drops the carriage return that ends a CRLF line. A line redrawn with bare carriage returns (a
 * progress counter) keeps only its last state, which is what a terminal would show.
 */
function lastCarriageSegment(line: string): string {
  const trimmed = line.endsWith("\r") ? line.slice(0, -1) : line
  return trimmed.slice(trimmed.lastIndexOf("\r") + 1)
}

/**
 * Turns a stream's reads into whole lines. A read ends wherever the pipe's buffer did, so a line
 * can arrive in pieces, and each piece was logged as a line of its own. The text after the last
 * newline now waits for the rest of its line, or for the stream to end.
 */
export class LineBuffer {
  private pending = ""

  constructor(private readonly emit: (line: string) => void) {}

  push(text: string): void {
    const parts = (this.pending + text).split("\n")
    const tail = parts.pop() ?? ""
    // A progress line redrawn with bare carriage returns would otherwise grow for as long as it
    // runs. Only its last state is kept; a final "\r" stays, as it may be half of a CRLF.
    const redrawn = tail.lastIndexOf("\r", tail.length - 2)
    this.pending = redrawn >= 0 ? tail.slice(redrawn + 1) : tail
    for (const part of parts) this.emit(lastCarriageSegment(part))
  }

  /** Emit the unterminated tail: the stream has ended and nothing more of it is coming. */
  flush(): void {
    if (this.pending === "") return
    const rest = this.pending
    this.pending = ""
    this.emit(lastCarriageSegment(rest))
  }
}

/**
 * npm prints a script's banner to both streams, so a line just logged from the other stream is a
 * repeat. The same line twice on one stream is the program's own output (two identical request
 * errors, say) and was being dropped along with the banners.
 */
class CrossStreamRepeats {
  private lastLine: string | null = null
  private lastStream: OutputStream | null = null

  isRepeat(line: string, stream: OutputStream): boolean {
    const repeat = this.lastLine === line && this.lastStream !== stream
    this.lastLine = line
    this.lastStream = stream
    return repeat
  }
}

export class ProcessManager {
  private child: ChildProcess | null = null
  private stopped = false
  private backoffMs: number
  /** Crashes in a row, each within `fastCrashMs` of its start. */
  private fastCrashes = 0
  private crashCount = 0
  private opts: ProcessOptions & {
    colour: string
    cwd: string
    env: Record<string, string>
    initialBackoffMs: number
    maxBackoffMs: number
    fastCrashMs: number
    giveUpWaitMs: number
    onStopped: () => void
    shell: boolean
  }
  private readonly prefix: string

  constructor(
    private readonly bin: string,
    private readonly args: string[],
    opts: ProcessOptions,
  ) {
    const merged = enhanceProcessOptions(opts.label, opts)
    this.opts = {
      colour: "\x1b[36m",
      cwd: process.cwd(),
      env: {},
      initialBackoffMs: 1_000,
      maxBackoffMs: 30_000,
      fastCrashMs: 5_000,
      giveUpWaitMs: 300_000,
      onStopped: () => {},
      shell: false,
      ...merged,
    }
    this.backoffMs = this.opts.initialBackoffMs
    this.prefix = this.opts.colour
      ? `${this.opts.colour}[${this.opts.label}]${RESET} `
      : `[${this.opts.label}] `
  }

  /** Start the process. Returns immediately, the process runs in the background. */
  start(): void {
    this.stopped = false
    void this.spawnAfter(this.opts.beforeStart)
  }

  /** How many times the process has exited with an error, or failed to start, so far. */
  get crashes(): number {
    return this.crashCount
  }

  /** Whether `stop()` has been called: the process is not restarted, and a watch on it can end. */
  get stopRequested(): boolean {
    return this.stopped
  }

  /**
   * Stop the process and everything it started, and clear the PID file. Ending the process alone
   * left what it started running: the server's Deno worker kept the functions port (FF12).
   *
   * `reason` is said in the process's own pane. A start that gave up on a service said why only in
   * dev's pane, so the service's pane ended on "restarting in 8000ms" and then nothing, for good
   * (0.9.2 release test N-FF2).
   */
  async stop(reason?: string): Promise<void> {
    if (reason !== undefined && !this.stopped) this.report(`${reason}. Stopped, and not restarting it.`)
    this.stopped = true
    if (this.child) await stopTree(this.child)
    await this.clearPid()
  }

  /** Spawns once `hook` has finished, unless stop() was called while it ran. */
  private async spawnAfter(hook: (() => void | Promise<void>) | undefined): Promise<void> {
    try {
      await hook?.()
    } catch (err) {
      this.report(`could not prepare the start, starting anyway: ${errorMessage(err)}`)
    }
    this.spawn()
  }

  private spawn(): void {
    if (this.stopped) return

    // Stamped before the spawn: on a loaded machine `spawn` returns after the child has been running
    // a while, and a life timed from then is short enough to count as a quick crash.
    const startedAt = Date.now()
    const child = spawn(this.bin, this.args, {
      env: { ...inheritedEnv(this.opts.inheritEnv), ...this.opts.env },
      cwd: this.opts.cwd,
      stdio: "pipe",
      ...(this.opts.shell ? { shell: true } : {}),
      ...treeSpawnOptions(),
    })
    this.child = child
    if (child.pid) this.writePid(child.pid)
    endTreeOnExit(child)
    this.pipeOutput(child)

    child.once("error", (err) => {
      if (this.stopped) return
      this.restartUnlessLooping(`failed to start: ${err.message}`, startedAt)
    })

    child.once("exit", (code, signal) => {
      if (this.stopped) return
      if (code === 0) {
        this.opts.onStopped()
        return
      }
      const what = `process exited (${signal ? `signal ${signal}` : `code ${code}`})`
      if (code === this.opts.finalExitCode) this.leaveStopped(what)
      else this.restartUnlessLooping(what, startedAt)
    })
  }

  /**
   * Restarts after a crash. From the {@link FAST_CRASH_LIMIT}th in a row within `fastCrashMs` of its
   * start, the wait doubles past `maxBackoffMs`, so a fix to what it needs is still picked up, and
   * once the wait reaches `giveUpWaitMs` it is left stopped. A run that lasted resets both.
   */
  private restartUnlessLooping(what: string, startedAt: number): void {
    this.crashCount++
    if (Date.now() - startedAt < this.opts.fastCrashMs) {
      this.fastCrashes++
    } else {
      this.fastCrashes = 0
      this.backoffMs = this.opts.initialBackoffMs
    }
    if (this.crashLooping() && this.backoffMs >= this.opts.giveUpWaitMs) {
      this.leaveStopped(`${what}, still crashing as it starts`, "Fix the error above, then restart supatype dev.")
      return
    }
    if (this.fastCrashes === FAST_CRASH_LIMIT) {
      const seconds = this.opts.fastCrashMs / 1_000
      this.report(`it has exited ${this.fastCrashes} times in a row within ${seconds}s of starting, so it is retried less often`)
    }
    this.report(`${what}, restarting in ${this.backoffMs}ms`)
    this.scheduleRestart()
  }

  private crashLooping(): boolean {
    return this.fastCrashes >= FAST_CRASH_LIMIT
  }

  /** Says the process is not restarted, and why, and tells the caller it has stopped for good. */
  private leaveStopped(what: string, advice?: string): void {
    this.report(`${what}, not restarting it.${advice !== undefined ? ` ${advice}` : ""}`)
    this.opts.onStopped()
  }

  /**
   * Logs the child's output a whole line at a time. Repeats are tracked per run: carried over, a
   * crashing program's error was dropped on every restart as a repeat of the run before, so the
   * log showed it once and then only the restarts.
   */
  private pipeOutput(child: ChildProcess): void {
    const repeats = new CrossStreamRepeats()
    for (const stream of ["stdout", "stderr"] as const) {
      const lines = new LineBuffer((line) => this.logLine(line, stream, repeats))
      const source = child[stream]
      if (!source) continue
      // Decoded as a stream, so a character split across two reads (Vite's "➜") stays whole.
      source.setEncoding("utf8")
      source.on("data", (text: string) => lines.push(text))
      source.on("end", () => lines.flush())
    }
  }

  private logLine(line: string, stream: OutputStream, repeats: CrossStreamRepeats): void {
    if (!line) return
    if (this.opts.shouldLogLine && !this.opts.shouldLogLine(line)) return
    if (repeats.isRepeat(line, stream)) return
    if (this.opts.onLine) {
      this.opts.onLine(line, stream)
      return
    }
    const target = stream === "stderr" ? process.stderr : process.stdout
    target.write(this.prefix + line + "\n")
  }

  /** A message of the manager's own about the process: the dashboard pane, or stderr. */
  private report(message: string): void {
    if (this.opts.onLine) {
      this.opts.onLine(message, "stderr")
      return
    }
    process.stderr.write(`${this.prefix}${message}\n`)
  }

  private scheduleRestart(): void {
    setTimeout(() => {
      this.backoffMs = this.crashLooping() ? this.backoffMs * 2 : Math.min(this.backoffMs * 2, this.opts.maxBackoffMs)
      void this.spawnAfter(this.opts.beforeRestart)
    }, this.backoffMs)
  }

  private writePid(pid: number): void {
    try {
      mkdirSync(this.opts.pidDir, { recursive: true })
      const signature = programSignature(this.bin, this.args)
      const lines = signature === undefined ? [String(pid)] : [String(pid), signature]
      writeFileSync(join(this.opts.pidDir, `${this.opts.label}.pid`), lines.join("\n"))
    } catch {
      // Non-fatal: PID tracking is best-effort.
    }
  }

  private async clearPid(): Promise<void> {
    try {
      await unlink(join(this.opts.pidDir, `${this.opts.label}.pid`))
    } catch {
      // Ignore: file may already be gone.
    }
  }
}

/** A service's pid file: its pid, and the program it runs (see {@link programSignature}) when known. */
export interface PidRecord {
  pid: number
  signature?: string
}

/**
 * The most specific path a service is started with: the last absolute one among its program and
 * arguments (the script `node` runs, or the binary itself). Its pid file records it, so a pid the
 * system has since given another program is never taken for the service (FF12 remainder).
 */
export function programSignature(bin: string, args: readonly string[]): string | undefined {
  return [bin, ...args].filter((part) => isAbsolute(part)).at(-1)
}

/** The pid file `label` in `pidDir`, or null when there is none or it names no pid. */
export function readPidRecord(pidDir: string, label: string): PidRecord | null {
  const pidFile = join(pidDir, `${label}.pid`)
  if (!existsSync(pidFile)) return null
  const [first = "", signature = ""] = readFileSync(pidFile, "utf8").split(/\r?\n/).map((line) => line.trim())
  const pid = Number(first)
  if (!Number.isInteger(pid) || pid <= 0) return null
  return signature === "" ? { pid } : { pid, signature }
}

/** Read a PID from a file (returns null if not found or stale). */
export function readPid(pidDir: string, label: string): number | null {
  return readPidRecord(pidDir, label)?.pid ?? null
}

/** How often a service switched off at the gateway for not answering is asked again. */
const LATE_POLL_MS = 1_000

/** What {@link superviseUntilReady} asks, and what it does once the service answers. */
interface ReadyWatch<T> {
  /** The service's answer, or undefined while it gives none. */
  probe: () => Promise<T | undefined>
  /** Switches the service back on at the gateway, given its answer. */
  onReady: (answer: T) => void | Promise<void>
  /** Whether the process has stopped for good (the supervisor gave up, which says so in its pane). */
  isGone: () => boolean
}

/**
 * Asks a service switched off at the gateway for not answering by its deadline until it does, and
 * hands the answer to `onReady`. Ends when the process stops for good or dev stops it. The service is
 * left with the crash-loop supervisor meanwhile: it was stopped instead, so nothing could switch it
 * on later (0.9.2 release test N-FF2). Holds nothing open, so dev may stop while it runs.
 */
export async function superviseUntilReady<T>(proc: ProcessManager, { probe, onReady, isGone }: ReadyWatch<T>): Promise<void> {
  const ended = (): boolean => isGone() || proc.stopRequested
  while (!ended()) {
    await sleep(LATE_POLL_MS, undefined, { ref: false })
    const answer = await probe()
    if (answer === undefined || ended()) continue
    await onReady(answer)
    return
  }
}

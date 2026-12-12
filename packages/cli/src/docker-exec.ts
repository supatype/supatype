/**
 * Every call the CLI makes to the Docker CLI, each with a limit on how long it may take.
 *
 * `init -y` asked Docker four things one after another (`ps`, `inspect`, `version`, `info`), each a
 * blocking spawn with no limit: on a loaded machine `docker info` alone took 14 seconds, and a
 * paused Docker Desktop can leave it hanging. The rest of the CLI spawned Docker the same way from
 * some thirty places, most with no limit, so one hung daemon held whichever command met it first.
 *
 * So nothing outside this file spawns `docker`. {@link askDocker} is the default: asynchronous, and
 * given up on after its limit. {@link askDockerSync} is for a caller that cannot wait on a promise,
 * with the same limit enforced by the spawn. {@link spawnDocker} is for the two calls meant to
 * outlive any limit, each ended by its owner: `logs --follow`, and the psql session that holds the
 * schema-push lock. A call a person watches and can stop, `compose up` or `docker build`, may pass
 * {@link NO_DOCKER_LIMIT}: a slow image pull is not a hang, and killing the client mid-pull leaves
 * the daemon pulling anyway.
 */
import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { killChildTree, killTreeSync, treeSpawnOptions } from "./process-tree.js"
import { execFileClosingStdin } from "./run-captured.js"

/** What one `docker` call answered. */
export interface DockerAnswer {
  /** Exit status; null when the call did not finish (timed out, or could not start). */
  status: number | null
  stdout: string
  stderr: string
  /** True when the limit ran out first. */
  timedOut: boolean
  /** True when there is no `docker` to run. */
  missing: boolean
  /** Why the spawn itself failed, when it did. */
  error?: string
}

/** No limit: only for a call a person watches and can stop, or one its owner ends (module comment). */
export const NO_DOCKER_LIMIT = "none"

/** How long a call may take: milliseconds, or {@link NO_DOCKER_LIMIT}. */
export type DockerLimit = number | typeof NO_DOCKER_LIMIT

/** How long `init` waits on any one Docker question. */
export const DOCKER_PROBE_TIMEOUT_MS = 5_000

/** A question Docker answers from its own state: `ps`, `inspect`, `volume`, `network`, `config`, `rm`, `stop`, `logs --tail`. */
export const DOCKER_QUERY_TIMEOUT_MS = 15_000

/** A command run in a container that already exists: `exec psql`, `pg_isready`. */
export const DOCKER_EXEC_TIMEOUT_MS = 60_000

/** A call that may pull an image first: `run`, a `pull` of one service, `manifest inspect` against a slow registry. */
export const DOCKER_PULL_TIMEOUT_MS = 600_000

/** Where and how a call runs. */
export interface DockerCall {
  cwd?: string
  env?: NodeJS.ProcessEnv
  /** Written to the call's stdin. */
  input?: string
  /** Through a shell: Docker Desktop's shim on Windows is found only that way. */
  shell?: boolean
  timeoutMs?: DockerLimit
}

/** Runs `docker <args>` within `timeoutMs`; injectable so tests can stand in a Docker that hangs. */
export type DockerRunner = (
  args: readonly string[],
  call: DockerCall & { shell: boolean; timeoutMs: DockerLimit },
) => Promise<DockerAnswer>

/** What to run for `docker`: the program, and whether it needs a shell. */
export interface DockerProgram {
  file: string
  shell: boolean
}

/**
 * The program a call runs. On Windows, `docker` is whatever Windows itself would run: PATH is
 * walked in order and, in each directory, the PATHEXT extensions are tried, so the first match wins.
 * An .exe or .com runs without a shell, so a limit ends it and not a shell around it; a .cmd or .bat
 * shim, or no match at all, needs the shell, which a spawn without one cannot do.
 */
export function dockerProgram(
  shell: boolean,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): DockerProgram {
  if (platform !== "win32") return { file: "docker", shell }
  const found = firstDockerOnPath(env)
  if (found === undefined || /\.(cmd|bat)$/i.test(found)) return { file: "docker", shell: true }
  return shell ? { file: found, shell: false } : { file: "docker", shell: false }
}

/** The first `docker` Windows would run from PATH, with its extension, when there is one. */
function firstDockerOnPath(env: NodeJS.ProcessEnv): string | undefined {
  const extensions = (envValue(env, "PATHEXT") ?? ".COM;.EXE;.BAT;.CMD").split(";").filter((ext) => ext !== "")
  for (const dir of windowsPath(env)) {
    for (const ext of extensions) {
      const path = join(dir, `docker${ext.toLowerCase()}`)
      if (existsSync(path)) return path
    }
  }
  return undefined
}

/** An environment variable by name, however the environment spells its case (Windows' is not). */
function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  return Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1]
}

/** The directories on Windows' PATH, which the environment may spell `Path`. */
function windowsPath(env: NodeJS.ProcessEnv): string[] {
  const value = envValue(env, "PATH") ?? ""
  return value.split(";").map((dir) => dir.trim().replace(/^"|"$/g, "")).filter((dir) => dir !== "")
}

/** The errno code a spawn failed with, when it did. */
function errnoCode(err: Error | null | undefined): string | undefined {
  return err !== null && err !== undefined && "code" in err && typeof err.code === "string" ? err.code : undefined
}

/** The working directory and environment of a call, as spawn options. */
function callPlace(call: DockerCall): { cwd?: string; env?: NodeJS.ProcessEnv } {
  return { ...(call.cwd !== undefined && { cwd: call.cwd }), ...(call.env !== undefined && { env: call.env }) }
}

/** Runs `docker <args>`, ending the whole process tree of a call that runs past its limit. */
export const runDocker: DockerRunner = (args, call) =>
  new Promise((resolve) => {
    const program = dockerProgram(call.shell, call.env)
    const options = { encoding: "utf8" as const, windowsHide: true, shell: program.shell, maxBuffer: 64 * 1024 * 1024, ...callPlace(call) }
    let abandoned = false
    // Set once the call is abandoned: the call resolves only after the tree is gone.
    let abandoning: Promise<void> | undefined
    // Stdin is closed after any input: `compose run` hands it to the engine, which may read it.
    const child = execFileClosingStdin(program.file, args, options, call.input, (err, stdout, stderr) => {
      if (timer !== undefined) clearTimeout(timer)
      const code = err !== null && "code" in err ? err.code : undefined
      const answer: DockerAnswer = {
        status: err === null ? 0 : typeof code === "number" ? code : null,
        stdout,
        stderr,
        timedOut: abandoned,
        missing: code === "ENOENT",
        ...(err !== null && typeof code !== "number" && { error: err.message }),
      }
      void (abandoning ?? Promise.resolve()).then(() => resolve(answer))
    })
    const timer =
      call.timeoutMs === NO_DOCKER_LIMIT
        ? undefined
        : setTimeout(() => {
            abandoned = true
            abandoning = abandon(child)
          }, call.timeoutMs)
    timer?.unref()
  })

/**
 * Past its limit a call is abandoned: its whole process tree is killed and waited for, so nothing
 * of it (`docker compose` and what it started) outlives the call holding its working directory,
 * and nothing keeps the CLI from exiting: under a shell, docker can hold the pipes open.
 */
async function abandon(child: ChildProcess): Promise<void> {
  await killChildTree(child)
  child.stdout?.destroy()
  child.stderr?.destroy()
  child.unref()
}

const TIMED_OUT: DockerAnswer = { status: null, stdout: "", stderr: "", timedOut: true, missing: false }

/**
 * `docker <args>`, answered within its limit (by default {@link DOCKER_PROBE_TIMEOUT_MS}) or reported
 * as timed out. The limit is kept here, not left to the runner, so a runner that never settles
 * cannot hold the caller either.
 */
export function askDocker(args: readonly string[], opts: DockerCall & { runner?: DockerRunner } = {}): Promise<DockerAnswer> {
  const { runner, ...call } = opts
  const timeoutMs = call.timeoutMs ?? DOCKER_PROBE_TIMEOUT_MS
  const answer = (runner ?? runDocker)(args, { ...call, shell: call.shell ?? false, timeoutMs })
  if (timeoutMs === NO_DOCKER_LIMIT) return answer
  let timer: NodeJS.Timeout | undefined
  const timedOut = new Promise<DockerAnswer>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs)
    timer.unref()
  })
  return Promise.race([answer, timedOut]).finally(() => clearTimeout(timer))
}

/** How a synchronous call's output is handled: captured, streamed to the terminal, or dropped. */
export type DockerStdio = "pipe" | "inherit" | "ignore"

/** {@link askDocker} for a caller that cannot wait on a promise; the limit is required. */
export function askDockerSync(args: readonly string[], call: DockerCall & { timeoutMs: DockerLimit; stdio?: DockerStdio }): DockerAnswer {
  const program = dockerProgram(call.shell === true, call.env)
  const result = spawnSync(program.file, [...args], {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    stdio: call.stdio ?? "pipe",
    ...treeSpawnOptions(),
    ...callPlace(call),
    ...(program.shell && { shell: true }),
    ...(call.input !== undefined && { input: call.input }),
    ...(call.timeoutMs !== NO_DOCKER_LIMIT && { timeout: call.timeoutMs, killSignal: "SIGKILL" as const }),
  })
  const code = errnoCode(result.error)
  // spawnSync ended the top process only; what it started is ended too through its process group.
  // Not on Windows: `taskkill /T` finds a tree from its live parent, and this one has just been
  // killed, so the call could only hit an unrelated process that was given the pid since. Those
  // callers are short questions; the long calls that start trees (`compose`) are asynchronous.
  if (code === "ETIMEDOUT" && result.pid !== undefined && process.platform !== "win32") killTreeSync(result.pid)
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    timedOut: code === "ETIMEDOUT",
    missing: code === "ENOENT",
    ...(result.error !== undefined && { error: result.error.message }),
  }
}

/**
 * A `docker` process its caller owns and ends: `logs --follow`, or the session holding the
 * schema-push lock. No limit, by design: each runs until its owner stops it (module comment).
 */
export function spawnDocker(args: readonly string[], options: SpawnOptions): ChildProcess {
  return spawn("docker", [...args], options)
}

/**
 * Whether Docker has `image` on this machine. A slow answer is waited through, as for any question
 * about the stack: read as "no", a timeout on a loaded machine made `supatype update` call an image
 * built here missing while Docker still held it. Only a Docker that never answers, or no `docker`
 * at all, is taken as "no".
 */
export function dockerHasImage(image: string): boolean {
  try {
    return askDockerState(["image", "inspect", image]).status === 0
  } catch (error) {
    if (error instanceof DockerNotResponding) return false
    throw error
  }
}

/**
 * How long a question about the stack's state is waited on: one limit per attempt, so a Docker
 * that is only slow (a daemon still starting, a loaded machine) gets time, and one that is hung
 * costs at most their sum, a minute, before it is reported.
 */
export const DOCKER_STATE_ATTEMPT_TIMEOUTS_MS: readonly number[] = [10_000, 20_000, 30_000]

/** The pause between attempts. */
const DOCKER_STATE_PAUSE_MS = 1_000

/** Docker did not answer a question about the stack, which says nothing about whether it runs. */
export class DockerNotResponding extends Error {
  constructor(readonly reason: string) {
    super(
      `Docker did not respond (${reason}), so whether the local stack is running could not be checked. ` +
        "Check that Docker is running and responsive (`docker ps`), then run this again.",
    )
    this.name = "DockerNotResponding"
  }
}

/** Blocks the thread for `ms`; the callers of {@link askDockerState} are synchronous. */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** What the Docker CLI says when it cannot reach its daemon, on Linux, macOS and Windows. */
const DAEMON_UNREACHABLE = /cannot connect to the docker daemon|error during connect|is the docker daemon running|docker_engine|docker daemon is not running|request returned 5[0-9][0-9]/i

/**
 * Whether Docker failed to answer, as opposed to answering with an error about the question (a
 * compose file that does not exist, an unknown service). The second is an answer.
 */
function unanswered(answer: DockerAnswer): boolean {
  return answer.timedOut || answer.missing || (answer.status !== 0 && DAEMON_UNREACHABLE.test(answer.stderr))
}

/** Why an answer is not one: what to say Docker did instead. */
function unansweredReason(answer: DockerAnswer): string {
  if (answer.missing) return "docker was not found"
  if (answer.timedOut) return "it timed out"
  const detail = answer.stderr.trim().split(/\r?\n/)[0] ?? ""
  return detail === "" ? `it exited with status ${String(answer.status)}` : detail
}

/**
 * A synchronous question about what is running, answered or thrown as {@link DockerNotResponding}.
 *
 * `docker ps` with nothing to list exits 0 with no output, so a timeout, a daemon that is down or
 * a failed call is never "nothing runs": reading it that way told a developer their stack was
 * stopped when Docker was only slow. A call that did not finish, or whose daemon could not be
 * reached, is tried again with a longer limit; a missing `docker` is not (waiting will not install
 * it). Any other answer, an error about the question included, is returned for the caller to read.
 */
export function askDockerState(args: readonly string[], call: Omit<DockerCall, "timeoutMs"> = {}): DockerAnswer {
  let last: DockerAnswer | undefined
  for (const [attempt, timeoutMs] of DOCKER_STATE_ATTEMPT_TIMEOUTS_MS.entries()) {
    if (attempt > 0) pause(DOCKER_STATE_PAUSE_MS)
    last = askDockerSync(args, { ...call, timeoutMs })
    if (!unanswered(last)) return last
    if (last.missing) break
  }
  throw new DockerNotResponding(unansweredReason(last ?? TIMED_OUT))
}

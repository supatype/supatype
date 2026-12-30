/**
 * The proxy and certificate settings `functions serve`'s worker starts with, held as the image holds
 * them (entrypoint.sh): the worker's own network-env.ts says which names Deno is told to ignore for
 * function code, and which values each isolate is handed instead.
 */
import { dirname, join } from "node:path"
import { runDeno, type DenoRun } from "./deno-run.js"

type RunDeno = (denoBin: string, args: string[], env: NodeJS.ProcessEnv) => DenoRun

/** The Deno a worker is about to run under, and what it is started with. */
export interface WorkerLaunch {
  denoBin: string
  workerMain: string
  /** `--env-file`, which may set a limit or a proxy too. */
  envFileArgs: readonly string[]
  env: NodeJS.ProcessEnv
}

export interface WorkerNetworkEnv {
  /** For `deno run`: nothing when functions run in the worker's own process. */
  args: string[]
  env: { SUPATYPE_NETWORK_ENV?: string }
}

/** Throws when the settings cannot be read, so no worker starts without them. */
export function workerNetworkEnv(launch: WorkerLaunch, run: RunDeno = (bin, args, env) => runDeno(bin, args, { env, timeout: 60_000 })): WorkerNetworkEnv {
  const ask = (...args: string[]): string => {
    const module = join(dirname(launch.workerMain), "network-env.ts")
    const answer = run(launch.denoBin, ["run", "--allow-env", ...launch.envFileArgs, module, ...args], launch.env)
    if (answer.status !== 0) throw new Error(`Could not read the functions worker's network settings: ${answer.stderr.trim()}`)
    return answer.stdout.trim()
  }
  const names = ask()
  return names === "" ? { args: [], env: {} } : { args: [`--ignore-env=${names}`], env: { SUPATYPE_NETWORK_ENV: ask("values") } }
}

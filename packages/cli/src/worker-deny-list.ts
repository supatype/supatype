/**
 * What a local worker's function code may not read: the project's env files and the CLI's
 * credentials. The worker's own module lists them (read-denials.ts), as it does in the image.
 */
import { dirname, join } from "node:path"
import { runDeno, type DenoRun } from "./deno-run.js"

type RunDeno = (denoBin: string, args: string[], env: NodeJS.ProcessEnv) => DenoRun

/** The project the list is made for, and the environment its worker is given. */
export interface DenyListProject {
  cwd: string
  env: NodeJS.ProcessEnv
}

/** The value of the worker's `--deny-read`. Throws when it cannot be made, so no worker starts without it. */
export function workerDenyList(denoBin: string, workerMain: string, project: DenyListProject, run: RunDeno = (bin, args, env) => runDeno(bin, args, { env, timeout: 60_000 })): string {
  const lister = join(dirname(workerMain), "read-denials.ts")
  const env: NodeJS.ProcessEnv = { ...project.env, SUPATYPE_PROJECT_DIR: project.cwd }
  delete env["SUPATYPE_FUNCTION_ENV_SNAPSHOT"]
  const answer = run(denoBin, ["run", "--allow-read", "--allow-env", lister], env)
  if (answer.status !== 0) {
    throw new Error(`Could not list the files functions may not read: ${answer.stderr.trim()}`)
  }
  return answer.stdout.trim()
}

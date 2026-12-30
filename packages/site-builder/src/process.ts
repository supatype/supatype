/**
 * Running dependency installation and the CLI's build command with output streamed through a
 * secret redactor. Child output is the only place a build log comes from, so every line is filtered
 * before it reaches stdout or stderr.
 */
import { spawn, type ChildProcess } from "node:child_process"
import { createInterface } from "node:readline"
import type { Readable, Writable } from "node:stream"
import { redactSecrets } from "./env.js"

export interface LoggedCommand {
  command: string
  args: readonly string[]
  cwd: string
  env: NodeJS.ProcessEnv
  secrets: readonly string[]
}

function pipeRedacted(input: Readable, output: Writable, secrets: readonly string[]): void {
  const lines = createInterface({ input, crlfDelay: Infinity })
  lines.on("line", (line) => output.write(`${redactSecrets(line, secrets)}\n`))
}

function watchChild(child: ChildProcess, secrets: readonly string[]): Promise<number> {
  if (child.stdout !== null) pipeRedacted(child.stdout, process.stdout, secrets)
  if (child.stderr !== null) pipeRedacted(child.stderr, process.stderr, secrets)
  return new Promise((resolveCode, reject) => {
    child.once("error", (err) => reject(new Error(`Could not start \`${child.spawnfile}\`: ${err.message}`)))
    child.once("close", (code) => resolveCode(code ?? 1))
  })
}

/** Runs one command with piped, redacted output and resolves its exit code. */
export async function runLoggedCommand(spec: LoggedCommand): Promise<number> {
  const child = spawn(spec.command, [...spec.args], {
    cwd: spec.cwd,
    env: spec.env,
    stdio: ["ignore", "pipe", "pipe"],
  })
  return watchChild(child, spec.secrets)
}

/**
 * Runs `<packageManager> install` in the app directory, with devDependencies: a site's build tools
 * often live there, and package managers leave them out under the image's NODE_ENV of production.
 */
export async function runInstall(packageManager: string, appDir: string, env: NodeJS.ProcessEnv, secrets: readonly string[]): Promise<void> {
  const installEnv = { ...env, NODE_ENV: "development" }
  const code = await runLoggedCommand({ command: packageManager, args: ["install"], cwd: appDir, env: installEnv, secrets })
  if (code !== 0) throw new Error(`Dependency installation failed with exit code ${code}`)
}

/** Runs `supatype build -- <command...>` in the app directory through the baked CLI. */
export async function runCliBuild(
  cliPath: string,
  appDir: string,
  buildCommand: readonly string[],
  env: NodeJS.ProcessEnv,
  secrets: readonly string[],
): Promise<void> {
  const args = ["build", "--", ...buildCommand]
  const code = await runLoggedCommand({ command: cliPath, args, cwd: appDir, env, secrets })
  if (code !== 0) throw new Error(`supatype build failed with exit code ${code}`)
}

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

export interface Install {
  packageManager: string
  appDir: string
  env: NodeJS.ProcessEnv
  secrets: readonly string[]
  /** Install exactly the lockfile and run no package's scripts: what Cloud asks for app builder sources. */
  locked: boolean
}

/**
 * `npm ci` fails when package-lock.json is missing or disagrees with package.json. Development
 * dependencies are what the build runs, and NODE_ENV=production would otherwise leave them out.
 */
const LOCKED_ARGS = ["ci", "--ignore-scripts", "--include=dev", "--no-audit", "--no-fund"]
const LOCKED_ENV = { npm_config_registry: "https://registry.npmjs.org/", npm_config_ignore_scripts: "true" }

/**
 * A site's build tools often live in devDependencies, and package managers leave those out under
 * the image's NODE_ENV of production, so the install alone runs as development.
 */
function installCommand(install: Install): LoggedCommand {
  const { packageManager, appDir: cwd, env, secrets, locked } = install
  if (!locked) return { command: packageManager, args: ["install"], cwd, env: { ...env, NODE_ENV: "development" }, secrets }
  return { command: "npm", args: LOCKED_ARGS, cwd, env: { ...env, ...LOCKED_ENV }, secrets }
}

/** Installs the app directory's dependencies, devDependencies included. */
export async function runInstall(install: Install): Promise<void> {
  const code = await runLoggedCommand(installCommand(install))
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

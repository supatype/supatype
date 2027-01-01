/**
 * Reads a project's `supatype.config.ts` for Cloud: the file an agent sent is evaluated in a child
 * process and answered as plain JSON, checked with the same `normalizeProjectJson` and
 * `validateProjectConfig` the CLI loads it with.
 *
 * This is the one place the compile runs the repo's code. The Job around it is the boundary (gVisor,
 * no network, a read-only root, a time limit); this module narrows what the code can reach as well:
 * the child gets an empty environment, only the sent files and `@supatype/*` packages are written
 * where it can import them, and a file that imports anything else is refused before it is evaluated.
 * `supatype.local.config.*` is never written down, never imported and never read.
 *
 * It runs only for a config-only request, never in a run that also compiles a schema: config code
 * can start a process that outlives it (the import scan cannot stop `process.getBuiltinModule`, `eval`
 * or `new Function`), and a compile prints the AST the control plane stores. When the evaluation ends
 * everything it started is killed (process-sweep.ts) before any answer is printed.
 */
import { spawnSync, type SpawnSyncOptions } from "node:child_process"
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, extname, join, posix } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import ts from "typescript"
import { isJsonObject } from "@supatype/shared"
import { moduleReferences, type ModuleReference } from "./compile-imports.js"
import type { ConfigAnswer, SentFile } from "./compile-request.js"
import { killEveryOtherProcess, killProcessGroup } from "./process-sweep.js"
import { normalizeProjectJson, validateProjectConfig } from "./project-config-validate.js"

/** How long the child may run before it is killed. */
export const DEFAULT_CONFIG_TIMEOUT_MS = 15_000

const MAX_OLD_SPACE_MB = 256
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024
const MAX_ERROR_CHARS = 2_000
const LOCAL_CONFIG = /^supatype\.local\.config\./
const SCANNED = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs", ".tsx", ".jsx"])
/** The @supatype packages a config may import that the image carries, and the stand-in for the CLI. */
const SHIPPED_PACKAGES = ["types", "shared", "schema-extract"] as const

export interface CompileOptions {
  /** How long the config evaluation may run, in milliseconds. */
  configTimeoutMs?: number
  /** The folder a compile looks for feature packages from: this package's own, unless a test says otherwise. */
  installedAt?: string
}

const isLocalConfig = (path: string): boolean => LOCAL_CONFIG.test(posix.basename(path))

/** The sent files by path, the local override left out: what the evaluation can ever see. */
function readableFiles(files: readonly SentFile[]): Map<string, string> {
  return new Map(files.filter((file) => !isLocalConfig(file.path)).map((file) => [file.path, file.content]))
}

/** The sent file a relative `specifier` names from `from`, resolved the way the loader does, or undefined. */
function resolveSent(from: string, specifier: string, sent: ReadonlyMap<string, string>): string | undefined {
  const base = posix.join(posix.dirname(from), specifier)
  if (base === ".." || base.startsWith("../")) return undefined
  const swapped = base.replace(/\.js$/, ".ts").replace(/\.mjs$/, ".mts").replace(/\.cjs$/, ".cts")
  const tries = [base, swapped, ...[".ts", ".mts", ".js", ".mjs", ".json"].map((ext) => base + ext)]
  const index = ["index.ts", "index.js", "index.mjs"].map((name) => posix.join(base, name))
  return [...tries, ...index].find((path) => sent.has(path))
}

/** Why one import is refused, or the sent file it leads to (undefined for an `@supatype/*` package). */
function followReference(reference: ModuleReference, from: string, sent: ReadonlyMap<string, string>, all: readonly SentFile[]): string | { refused: string } | undefined {
  const text = reference.text
  if (text === undefined) return { refused: `${from}: only a string literal can be imported by a config sent to Cloud` }
  if (text.startsWith("@supatype/")) return undefined
  if (!text.startsWith(".")) {
    return { refused: `${from}: cannot import "${text}": a config sent to Cloud may import only its own files and @supatype/* packages` }
  }
  const found = resolveSent(from, text, sent)
  if (found !== undefined) return found
  const local = all.some((file) => isLocalConfig(file.path) && resolveSent(from, text, new Map([[file.path, ""]])) !== undefined)
  return { refused: local ? `${from}: "${text}" is supatype.local.config, which Cloud never reads` : `${from}: cannot find "${text}" among the files sent` }
}

/** The first import under `entry` that the evaluation must not follow, or undefined when every one is allowed. */
export function configImportProblem(entry: string, files: readonly SentFile[]): string | undefined {
  const sent = readableFiles(files)
  const seen = new Set<string>([entry])
  const queue = [entry]
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (!SCANNED.has(extname(file))) continue
    const source = ts.createSourceFile(file, sent.get(file) ?? "", ts.ScriptTarget.Latest, false)
    for (const reference of moduleReferences(source)) {
      const next = followReference(reference, file, sent, files)
      if (typeof next === "object") return next.refused
      if (next !== undefined && !seen.has(next)) {
        seen.add(next)
        queue.push(next)
      }
    }
  }
  return undefined
}

/** Where this package's own `node_modules/@supatype` is: the monorepo's and the image's both have it. */
function shippedPackage(name: string): string {
  return fileURLToPath(new URL(`../node_modules/@supatype/${name}`, import.meta.url))
}

/** The CLI stand-in: a package that re-exports `config-sdk` from beside this file, built or from source. */
function writeCliStandIn(root: string): void {
  const own = fileURLToPath(import.meta.url)
  const sdk = pathToFileURL(join(dirname(own), `config-sdk${extname(own)}`)).href
  const pkg = join(root, "node_modules", "@supatype", "cli")
  mkdirSync(pkg, { recursive: true })
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "@supatype/cli", type: "module", main: "index.mjs", exports: { ".": "./index.mjs" } }))
  writeFileSync(join(pkg, "index.mjs"), `export * from ${JSON.stringify(sdk)}\n`)
}

/** The sent files and the packages a config may import, laid out as a project the loader can run. */
function writeProject(root: string, sent: ReadonlyMap<string, string>): void {
  for (const [path, content] of sent) {
    const target = join(root, ...path.split("/"))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content, "utf8")
  }
  mkdirSync(join(root, "node_modules", "@supatype"), { recursive: true })
  for (const name of SHIPPED_PACKAGES) symlinkSync(shippedPackage(name), join(root, "node_modules", "@supatype", name), "junction")
  writeCliStandIn(root)
}

/**
 * The TypeScript loader this package carries, the one the CLI evaluates a config with, as an
 * `--import` URL. It runs inside the one Node process, so the time limit kills everything the
 * config started.
 */
function tsxLoaderUrl(): string {
  return pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href
}

/** The snippet the child runs: import the config and print its default export as JSON, as the CLI's loader does. */
function evalSnippet(configUrl: string): string {
  return `const mod = await import(${JSON.stringify(configUrl)})\nprocess.stdout.write(JSON.stringify(mod.default ?? mod))\n`
}

interface Evaluation {
  stdout: string
  failure: string | undefined
}

/** Runs the config in a child with an empty environment and a time limit, and says why when it did not print. */
/** Its own process group on POSIX, so the whole group can be killed when it ends. Node honours it for spawnSync but does not type it. */
const DETACHED: SpawnSyncOptions & { detached?: boolean } = process.platform === "win32" ? {} : { detached: true }

function runChild(root: string, configPath: string, timeoutMs: number): Evaluation {
  const runner = join(root, ".supatype-eval.mjs")
  writeFileSync(runner, evalSnippet(pathToFileURL(join(root, ...configPath.split("/"))).href), "utf8")
  // Output goes to files, not pipes: a process the config leaves behind could hold a pipe open and
  // keep this call waiting past the time limit.
  const outPath = join(root, ".supatype-out")
  const errPath = join(root, ".supatype-err")
  const outFd = openSync(outPath, "w")
  const errFd = openSync(errPath, "w")
  let result: ReturnType<typeof spawnSync>
  try {
    result = spawnSync(process.execPath, [`--max-old-space-size=${MAX_OLD_SPACE_MB}`, "--import", tsxLoaderUrl(), runner], {
      cwd: root,
      env: {},
      stdio: ["ignore", outFd, errFd],
      timeout: timeoutMs,
      killSignal: "SIGKILL",
      ...DETACHED,
    })
  } finally {
    closeSync(outFd)
    closeSync(errFd)
  }
  killProcessGroup(result.pid)
  killEveryOtherProcess()
  return judged(result, { configPath, timeoutMs, root, outPath, errPath })
}

interface Finished {
  configPath: string
  timeoutMs: number
  root: string
  outPath: string
  errPath: string
}

/** What a finished evaluation printed, or why it did not print. */
function judged(result: ReturnType<typeof spawnSync>, done: Finished): Evaluation {
  const { configPath, timeoutMs, root } = done
  if (result.error !== undefined) {
    const timedOut = "code" in result.error && result.error.code === "ETIMEDOUT"
    return { stdout: "", failure: timedOut ? `${configPath} did not finish within ${Math.round(timeoutMs / 1000)} seconds` : `${configPath} could not be evaluated: ${result.error.message}` }
  }
  const stdout = readBounded(done.outPath)
  if (result.status !== 0) return { stdout: "", failure: `${configPath} could not be evaluated:\n${scrub(readBounded(done.errPath) || stdout || "", root)}` }
  if (stdout === undefined) return { stdout: "", failure: `${configPath} printed more than ${MAX_OUTPUT_BYTES} bytes` }
  return { stdout, failure: undefined }
}

/** The text of `path`, or undefined when it is larger than the output limit. */
function readBounded(path: string): string | undefined {
  return statSync(path).size > MAX_OUTPUT_BYTES ? undefined : readFileSync(path, "utf8")
}

/** What the child printed with the scratch directory taken out and the length bounded. */
function scrub(text: string, root: string): string {
  return text.split(root).join(".").split(root.replace(/\\/g, "/")).join(".").trim().slice(0, MAX_ERROR_CHARS)
}

/** The printed JSON, normalized and validated the way the CLI does, or the message that refused it. */
function validated(stdout: string, configPath: string): ConfigAnswer {
  try {
    const parsed: unknown = JSON.parse(stdout)
    const config = validateProjectConfig(normalizeProjectJson(parsed), posix.basename(configPath))
    const plain: unknown = JSON.parse(JSON.stringify(config))
    return isJsonObject(plain) ? { config: plain } : { config_error: `${configPath} is not a config object` }
  } catch (err) {
    return { config_error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * The project config at `configPath` among `files`, as plain JSON or the reason there is none. Never
 * throws: every failure is an answer for the agent to act on.
 */
export function evaluateConfig(configPath: string, files: readonly SentFile[], options: CompileOptions = {}): ConfigAnswer {
  const sent = readableFiles(files)
  if (!sent.has(configPath)) return { config_error: `${configPath} is not among the files sent` }
  const problem = configImportProblem(configPath, files)
  if (problem !== undefined) return { config_error: problem }
  const root = mkdtempSync(join(tmpdir(), "supatype-config-"))
  try {
    writeProject(root, sent)
    const run = runChild(root, configPath, options.configTimeoutMs ?? DEFAULT_CONFIG_TIMEOUT_MS)
    return run.failure === undefined ? validated(run.stdout, configPath) : { config_error: run.failure }
  } catch (err) {
    return { config_error: `${configPath} could not be evaluated: ${err instanceof Error ? err.message : String(err)}` }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/**
 * Writes the hooks and functions of the feature packages a schema uses into the project, where the
 * worker, a deploy and a container build already look for them.
 *
 * They are written again from the installed package every time, so an update of the package is all it
 * takes, and a copy can never fall behind. A starter is the exception: it is written once, for the
 * developer to fill in, and is theirs from then on.
 */
import { existsSync, mkdirSync, readdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { toPosixPath } from "@supatype/shared"
import { featurePackagesOf } from "@supatype/schema-extract/ast-read"
import {
  FEATURE_PACKAGES,
  findFeaturePackage,
  handlerSources,
  requireFeaturePackage,
  type FeaturePackage,
  type HandlerKind,
} from "@supatype/schema-extract/feature-packages"
import { loadSchemaAst } from "./config.js"
import { errorMessage } from "./error-message.js"
import { generatedHandler, handlerPath, isGeneratedHandler, isUntouchedHandler, readHandler } from "./feature-grants.js"
import { hooksPathFromProject, preferredFunctionsPathFromProject, schemaPathFromProject, type SupatypeProjectConfig } from "./project-config.js"
import { info, warn } from "./ui/messages.js"
import { writeIfChanged } from "./write-if-changed.js"

/** Left when handlers were written and the running worker has not been told. */
const PENDING_RELOAD = "feature-handlers-pending"

const KINDS: readonly HandlerKind[] = ["hooks", "functions"]

type HandlerDirs = Record<HandlerKind, string>

/**
 * Writes the project's feature package handlers as its schema and what is installed have them.
 * Returns a line for each file written. Throws when a package the schema uses is not
 * installed, or when one of its handlers has the name of a handler the project wrote itself.
 *
 * To be called before the hooks or the service role grants of a push are checked: both look at the
 * files on disk. One that is no longer wanted stays until {@link removeStaleFeatureHandlers}. `ast` is
 * the schema when the caller has it, so that it is not read twice.
 */
export function syncFeatureHandlers(cwd: string, config: SupatypeProjectConfig, ast?: unknown): string[] {
  const schemaPath = schemaPathFromProject(config, cwd)
  const dirs = handlerDirs(cwd, config)
  // A project that never had a feature package stops here, before its schema is read.
  const installed = FEATURE_PACKAGES.some((name) => findFeaturePackage(name, dirname(schemaPath)) !== undefined)
  if (!installed && generatedHandlers(dirs).length === 0) return []

  const packages = packagesOf(ast ?? loadSchemaAst(schemaPath, cwd), schemaPath)
  const wanted = wantedHandlers(packages, dirs)
  refuseOwnHandlers(cwd, wanted)
  const written = [...wanted].filter(([path, text]) => writeHandler(path, text)).map(([path]) => path)
  const started = packages.flatMap((pkg) => writeStarters(pkg, dirs.hooks))
  if (written.length + started.length > 0) markPendingReload(cwd)
  return [
    ...written.map((path) => `Written from its package: ${projectPath(cwd, path)}`),
    ...started.map((path) => `Yours to fill in: ${projectPath(cwd, path)}`),
  ]
}

/**
 * Removes the handlers no package of the applied `ast` brings any more. Returns a line for each.
 *
 * Only after the schema applied: a push that is refused leaves the tables as they were, and a table
 * whose hook is gone from disk refuses every write.
 */
export function removeStaleFeatureHandlers(cwd: string, config: SupatypeProjectConfig, ast: unknown): string[] {
  const dirs = handlerDirs(cwd, config)
  const generated = generatedHandlers(dirs)
  if (generated.length === 0) return []
  const wanted = wantedHandlers(packagesOf(ast, schemaPathFromProject(config, cwd)), dirs)
  const removed = generated.filter((path) => !wanted.has(path))
  for (const path of removed) removeHandler(path)
  return removed.map((path) => `Removed, as no package brings it now: ${projectPath(cwd, path)}`)
}

function handlerDirs(cwd: string, config: SupatypeProjectConfig): HandlerDirs {
  return { hooks: hooksPathFromProject(config, cwd), functions: preferredFunctionsPathFromProject(config, cwd) }
}

/** The installed packages a schema uses. */
function packagesOf(ast: unknown, schemaPath: string): FeaturePackage[] {
  return featurePackagesOf(ast).map(({ name }) => requireFeaturePackage(name, dirname(schemaPath)))
}

/** `path` as the project names it, the same on every system. */
function projectPath(cwd: string, path: string): string {
  return toPosixPath(relative(cwd, path))
}

/** The handlers in the project that a feature package wrote, now or earlier, and nobody has edited. */
function generatedHandlers(dirs: HandlerDirs): string[] {
  return KINDS.flatMap((kind) => generatedIn(dirs[kind]))
}

/**
 * {@link syncFeatureHandlers} for a command that starts a stack, which a schema that cannot be read
 * must not stop: the push that follows says what is wrong with it.
 */
export function writeFeatureHandlersOrWarn(cwd: string, config: SupatypeProjectConfig): void {
  try {
    for (const line of syncFeatureHandlers(cwd, config)) info(line)
  } catch (err) {
    warn(`The hooks and functions your packages bring are not up to date: ${errorMessage(err)}`)
  }
}

/** Every handler the packages bring, as its path in the project to its text. */
function wantedHandlers(packages: readonly FeaturePackage[], dirs: HandlerDirs): Map<string, string> {
  const wanted = new Map<string, string>()
  for (const pkg of packages) {
    for (const kind of KINDS) {
      for (const [name, source] of Object.entries(handlerSources(pkg.handlers[kind]))) {
        wanted.set(handlerPath(dirs[kind], name), generatedHandler(pkg, name, source))
      }
    }
  }
  return wanted
}

/** Throws before anything is written when a package's handler would take the place of the project's own. */
function refuseOwnHandlers(cwd: string, wanted: ReadonlyMap<string, string>): void {
  const own = [...wanted.keys()].flatMap((path) => {
    const flat = `${dirname(path)}.ts`
    const text = readHandler(path)
    return [...(text !== undefined && !isGeneratedHandler(text) ? [path] : []), ...(existsSync(flat) ? [flat] : [])]
  })
  if (own.length === 0) return
  const names = own.map((path) => projectPath(cwd, path)).join(", ")
  throw new Error(`A package in your schema brings its own version of ${names}. Rename yours, then run this again.`)
}

function writeHandler(path: string, text: string): boolean {
  if (readHandler(path) === text) return false
  mkdirSync(dirname(path), { recursive: true })
  return writeIfChanged(path, text)
}

/** Writes each starter the project does not have yet. */
function writeStarters(pkg: FeaturePackage, hooksDir: string): string[] {
  const missing = Object.entries(handlerSources(pkg.starters)).filter(
    ([name]) => !existsSync(handlerPath(hooksDir, name)) && !existsSync(join(hooksDir, `${name}.ts`)),
  )
  return missing.map(([name, source]) => {
    const path = handlerPath(hooksDir, name)
    writeHandler(path, source)
    return path
  })
}

function generatedIn(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter((entry) => isUntouchedHandler(entry.name, readHandler(handlerPath(dir, entry.name)) ?? ""))
    .map((entry) => handlerPath(dir, entry.name))
}

/** Removes the file, and its folder unless the developer keeps something else there. */
function removeHandler(path: string): void {
  rmSync(path, { force: true })
  if (readdirSync(dirname(path)).length === 0) rmdirSync(dirname(path))
}

export function markPendingReload(cwd: string): void {
  mkdirSync(join(cwd, ".supatype"), { recursive: true })
  writeFileSync(join(cwd, ".supatype", PENDING_RELOAD), "")
}

/**
 * Whether handlers were written since the worker last started on what is on disk. A push that was
 * refused after writing them leaves this for the push that goes through.
 */
export function isReloadPending(cwd: string): boolean {
  return existsSync(join(cwd, ".supatype", PENDING_RELOAD))
}

/** To be called once the worker has restarted. */
export function clearPendingReload(cwd: string): void {
  rmSync(join(cwd, ".supatype", PENDING_RELOAD), { force: true })
}

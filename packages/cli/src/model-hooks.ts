/**
 * Validate the lifecycle hooks a schema declares against the functions that exist.
 *
 * A hook names a function directory. If the name is wrong, the honest failure is at push time with
 * the path we searched, not at runtime, where the symptom is a hook that never fires and a write
 * that quietly succeeds unvalidated. That silence is the whole reason this check exists.
 *
 * Kept out of the extractor on purpose: resolving the functions directory needs the project config,
 * and the extractor is a leaf that reads type syntax and nothing else.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { generateHooksModule, hooksModuleSource } from "./hooks-generator.js"
import { discoverHandlersInDir } from "./functions-discovery.js"
import { readJsonObjectFile } from "./json-file.js"
import { serviceSwitch } from "./route-manifest.js"
import type { SupatypeProjectConfig } from "./project-config.js"
import { writeIfChanged } from "./write-if-changed.js"
import { compiledIntegrationsOrWarn } from "./integrations/deploy-maps.js"
import { warn } from "./ui/messages.js"
import { applyManifestMaps, type ManifestMaps } from "@supatype/shared"
import {
  declaredHooks,
  declaredValidators,
  manifestMaps,
  type DeclaredHook,
  type DeclaredValidator,
} from "@supatype/schema-extract/manifest-maps"

export {
  declaredHooks,
  declaredValidators,
  DEFAULT_HOOK_TIMEOUT_MS,
  hookTableOf,
  manifestHooks,
  manifestMaps,
  manifestValidators,
  type DeclaredHook,
  type DeclaredValidator,
} from "@supatype/schema-extract/manifest-maps"

/** Function directory names available to be used as hooks. */
function availableFunctions(hooksDir: string): string[] {
  if (!existsSync(hooksDir)) return []
  return readdirSync(hooksDir)
    .filter((entry) => !entry.startsWith("_") && !entry.startsWith("."))
    .filter((entry) => {
      const full = join(hooksDir, entry)
      // A function is a directory with an index.ts, matching how the worker discovers them.
      return statSync(full).isDirectory() && existsSync(join(full, "index.ts"))
    })
    .sort()
}

/**
 * Lines describing every hook whose function is missing, empty when all resolve.
 *
 * Returns the message rather than throwing so the caller decides how to fail: `push` stops, while
 * `doctor` can report several problems at once.
 */
export function validateModelHooks(
  ast: unknown,
  hooksDir: string,
  cwd: string,
): string[] {
  const hooks = declaredHooks(ast)
  if (hooks.length === 0) return []

  const available = availableFunctions(hooksDir)
  const known = new Set(available)
  const missing = hooks.filter((hook) => !known.has(hook.function))
  if (missing.length === 0) return []

  const where = relative(cwd, hooksDir) || hooksDir
  const lines = missing.map(
    (hook) => `  ${hook.model}.${hook.event} → "${hook.function}" (no ${where}/${hook.function}/index.ts)`,
  )
  lines.push("")
  lines.push(
    available.length > 0
      ? `Hooks found in ${where}: ${available.join(", ")}`
      : `No hooks found in ${where}. Create one with: supatype hooks new <name>`,
  )
  return lines
}

/**
 * Write `hooks/_supatype/hooks.ts`, under the project's hooks directory (`hooksPathFromProject`),
 * or remove a stale one when no hooks remain.
 *
 * Removal matters as much as writing: deleting the last hook from a schema should leave no typed
 * module behind claiming tables are hooked, and a handler importing it should start failing to
 * compile rather than sitting there dead. While a handler is still there, though, the module stays,
 * with no table: a handler `hooks new` made before any model names it imports it, and without it
 * that handler failed to load again on the next push (round 8, C-1).
 *
 * Returns the project-relative path written, or null when there was nothing to write.
 */
export function writeHooksModule(cwd: string, hooksDir: string, ast: unknown): string | null {
  const module = generateHooksModule(ast)
  const file = hooksModulePath(hooksDir)
  if (module !== null) return writeModule(cwd, file, module)
  if (discoverHandlersInDir(hooksDir).length > 0) return writeModule(cwd, file, hooksModuleSource(ast))
  removeModule(file)
  return null
}

/** Removes the module at `file`, and its folder when nothing else is left in it. */
function removeModule(file: string): void {
  if (existsSync(file)) rmSync(file, { force: true })
  const dir = dirname(file)
  if (existsSync(dir) && readdirSync(dir).length === 0) rmSync(dir, { recursive: true, force: true })
}

/**
 * `hooks/_supatype/hooks.ts` for a handler just scaffolded, when there is none yet: the module a push
 * writes for `ast`, with no table when no model names a hook. The handler imports it, and without
 * it the handler failed to load until a push wrote it (round 6c, N30). One already there is left
 * as the last push wrote it. Returns the project-relative path written, or null.
 */
export function ensureHooksModule(cwd: string, hooksDir: string, ast: unknown): string | null {
  const file = hooksModulePath(hooksDir)
  if (existsSync(file)) return null
  return writeModule(cwd, file, hooksModuleSource(ast))
}

function hooksModulePath(hooksDir: string): string {
  return join(hooksDir, "_supatype", "hooks.ts")
}

/**
 * Writes `module` to `file`, making its directory. The path relative to `cwd`, or null when `file`
 * already held it: push said "Hook handler types written to" every time, writing nothing new.
 */
function writeModule(cwd: string, file: string, module: string): string | null {
  mkdirSync(dirname(file), { recursive: true })
  if (!writeIfChanged(file, module)) return null
  return relative(cwd, file) || file
}

/**
 * Validators naming a function that does not exist, as lines for a push failure.
 *
 * Shares `availableFunctions` with the hook check, so "what counts as a function" cannot come to
 * mean two things.
 */
export function validateModelValidators(
  ast: unknown,
  hooksDir: string,
  cwd: string,
): string[] {
  const validators = declaredValidators(ast)
  if (validators.length === 0) return []

  const available = availableFunctions(hooksDir)
  const known = new Set(available)
  const missing = validators.filter((entry) => !known.has(entry.function))
  if (missing.length === 0) return []

  const where = relative(cwd, hooksDir) || hooksDir
  const lines = missing.map(
    (entry) =>
      `  ${entry.model}.${entry.field} → "${entry.function}" (no ${where}/${entry.function}/index.ts)`,
  )
  lines.push("")
  lines.push(
    available.length > 0
      ? `Functions found in ${where}: ${available.join(", ")}`
      : `No functions found in ${where}. Create one with: supatype hooks new <name>`,
  )
  return lines
}

/**
 * Merge the hook and validator maps into an existing `.supatype/manifest.json`.
 *
 * Both keys are written here rather than in two functions, because they fail together and for the
 * same reason: each is a map the server reads to decide what to call around a write, and a manifest
 * carrying a stale one calls the wrong thing or nothing at all. A validator that is never called is
 * the worse half of that: the schema says the field is checked, and no error appears anywhere,
 * because the write simply succeeds.
 *
 * `cache` is here for a third reason of the same kind: the declaration is a ceiling the server
 * enforces, and a manifest carrying a stale one lets a table be cached that the schema has since
 * stopped permitting, or stops one the schema now allows, which is merely slow rather than wrong.
 * The first of those is why it is written at push and not left to drift.
 *
 * **Only updates a manifest that is already there.** Creating one from scratch here would be a
 * hazard: a manifest carrying only hooks says nothing of functions, so the server keeps its start
 * value, off where no worker is configured (native dev), the exact defect this repo once fixed,
 * arriving by a different door. The compose path owns creation; this owns two keys.
 *
 * Returns true when the file was rewritten.
 */
export function syncManifestHooks(cwd: string, ast: unknown, config: SupatypeProjectConfig, carried?: ManifestMaps): boolean {
  const manifestPath = join(cwd, ".supatype", "manifest.json")
  if (!existsSync(manifestPath)) return false

  // Malformed: the server will complain about it far more clearly than we can here.
  const parsed = readJsonObjectFile(manifestPath)
  if (parsed === undefined) return false

  // A push passes the maps its preflight built. Otherwise the definitions, which are not part of the
  // schema, come from the project's folder; one that does not compile leaves the manifest's as they
  // were (said once), and the push preflight is what refuses it.
  const maps = carried ?? manifestMaps(ast, config, compiledIntegrationsOrWarn(cwd, config, warn))
  if (!applyManifestMaps(parsed, maps)) return false

  writeFileSync(manifestPath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8")
  return true
}

/** Said when the manifest's hook, validator and cache maps were rewritten. */
export const HOOK_MAPS_WRITTEN = "Hook and validator maps written to .supatype/manifest.json"

export interface HooksReport {
  declared: DeclaredHook[]
  /** Hooks whose function directory is missing. */
  missing: DeclaredHook[]
  /** True when a manifest exists and says the functions subsystem is off. */
  functionsDisabled: boolean
  /** True when a manifest exists but carries no hook map, so the server has nothing to call. */
  mapMissing: boolean
  /** Field validators declared across the schema. */
  validators: DeclaredValidator[]
  /**
   * Validators whose function directory is missing.
   *
   * Reported apart from `missing` because the consequence is different and worth saying plainly: a
   * missing hook is a lifecycle step that will not run, a missing validator is a field written
   * unchecked.
   */
  validatorsMissing: DeclaredValidator[]
  /** True when validators are declared and the manifest carries no validator map. */
  validatorMapMissing: boolean
}

/**
 * What `supatype doctor` needs to answer "will my hooks actually run?".
 *
 * Local facts only: the schema, the functions on disk, and the manifest the server reads. No probe
 * of a running worker, so the answer is the same whether or not the stack is up, and a report that
 * needs a stack is a report nobody runs before deploying.
 *
 * The case worth catching: hooks declared while functions are switched off. Nothing fails, no error
 * appears, and every hook silently never fires.
 */
export function hooksReport(cwd: string, hooksDir: string, ast: unknown): HooksReport {
  const declared = declaredHooks(ast)
  const validators = declaredValidators(ast)
  const manifestPath = join(cwd, ".supatype", "manifest.json")

  let functionsDisabled = false
  let mapMissing = false
  let validatorMapMissing = false
  if ((declared.length > 0 || validators.length > 0) && existsSync(manifestPath)) {
    // Unparseable: the server reports that far better than a doctor line could.
    const parsed = readJsonObjectFile(manifestPath)
    if (parsed !== undefined) {
      functionsDisabled = serviceSwitch(parsed, "functions") === false
      mapMissing = declared.length > 0 && parsed["hooks"] === undefined
      validatorMapMissing = validators.length > 0 && parsed["validators"] === undefined
    }
  }

  const known = new Set(
    existsSync(hooksDir)
      ? readdirSync(hooksDir).filter(
          (entry) =>
            !entry.startsWith("_") &&
            !entry.startsWith(".") &&
            statSync(join(hooksDir, entry)).isDirectory() &&
            existsSync(join(hooksDir, entry, "index.ts")),
        )
      : [],
  )

  return {
    declared,
    missing: declared.filter((hook) => !known.has(hook.function)),
    functionsDisabled,
    mapMissing,
    validators,
    validatorsMissing: validators.filter((entry) => !known.has(entry.function)),
    validatorMapMissing,
  }
}

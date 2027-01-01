/**
 * Package a project's hooks, and the functions its validators name, for a stack the push reaches over
 * the network: Cloud, or a linked self-host stack (whose control plane writes them back into the
 * project's layout).
 *
 * What a hook may be depends on the target (`targetHookSupport`). A managed project
 * has no directory, its worker reads a ConfigMap, whose keys may only contain alphanumerics, `-`,
 * `_` and `.`, so Cloud takes each hook as its one module, flattened here, where it can be checked
 * and explained, rather than in the deploy route where a dropped file would be silent. A server
 * writes the hook's directory back as the project keeps it, so it takes every file the worker loads.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { join, posix, relative } from "node:path"

import { ADAPTER_IMPORT, ADAPTER_NAME, FLATTENED_ADAPTER_IMPORT, flattenHookSource, type HookMap } from "@supatype/shared"
import { declaredHandlerNames, manifestHooks } from "@supatype/schema-extract/manifest-maps"
import type { HookFiles } from "./resolve-target.js"
import { packHookFiles } from "./hook-outside-imports.js"
import { readWorkerFiles, relativeSpecifiers } from "./worker-module-files.js"

/** One handler as the deploy body carries it: its entry, flattened, and for a server every file of it. */
export interface HookHandlerUpload {
  name: string
  /** The entry module, flattened and import-rewritten. */
  source: string
  /** Every file of the hook's directory by its `/` path, as the project keeps it (a server only). */
  files?: Record<string, string>
}

/** A hook that failed the checks before upload, and why, said for the person who pushed it. */
export interface HookFailure {
  name: string
  reason: string
}

export interface HookUpload {
  handlers: HookHandlerUpload[]
  /** table → event → config, exactly as the manifest would carry it: every hook, failed or not. */
  map: HookMap
  /** The hooks that failed the checks, which the deploy keeps on the target as they are. */
  failed: HookFailure[]
}

/** A hook's directory, and how to name it in a message. */
interface HookDir {
  name: string
  dir: string
  /** `<hooks dir>/<name>`, relative to the project. */
  where: string
  /** The project root. */
  root: string
}

/**
 * Read the hooks a schema actually names, and the functions its validators name, ready to upload
 * to a target that takes hooks as `hookFiles` says. Validators name functions in the same directory
 * as hooks, and a stack whose map names a validator it was never sent refuses every write to that
 * column.
 *
 * `integrationHooks` are the ones the project's integrations name, which the schema does not
 * (handler-names.ts): an event or a connection whose hook was never sent fails on every try.
 *
 * **Named-only**, not every directory under `hooks/`: an unnamed handler would sit on the worker
 * holding the service-role key with nothing able to call it. Uploading it buys nothing and widens what
 * runs with that credential.
 *
 * Each hook is checked on its own. One that cannot be uploaded faithfully (no index.ts, an import that resolves to
 * no file or outside the project, a file that cannot be read) is in `failed` with why, said for a
 * terminal, and the others are still sent: uploading it anyway would deploy a hook that fails to
 * import, which reads to the caller as the table's writes being broken for no visible reason.
 */
export function readHookUpload(
  cwd: string,
  hooksDir: string,
  ast: unknown,
  hookFiles: HookFiles,
  integrationHooks: readonly string[] = [],
): HookUpload | null {
  const names = [...new Set([...declaredHandlerNames(ast), ...integrationHooks])].sort()
  if (names.length === 0) return null
  const root = relative(cwd, hooksDir) || hooksDir
  const handlers: HookHandlerUpload[] = []
  const failed: HookFailure[] = []
  for (const name of names) {
    const hook = { name, dir: join(hooksDir, name), where: posix.join(root.replace(/\\/g, "/"), name), root: cwd }
    try {
      handlers.push(checkedHandler(hook, hookFiles))
    } catch (err) {
      failed.push({ name, reason: err instanceof Error ? err.message : String(err) })
    }
  }
  return { handlers, map: manifestHooks(ast), failed }
}

/** One hook as `hookFiles` says the target takes it; throws why when it cannot be uploaded faithfully. */
function checkedHandler(hook: HookDir, hookFiles: HookFiles): HookHandlerUpload {
  if (!existsSync(join(hook.dir, "index.ts"))) throw new Error(`Hook "${hook.name}" has no ${hook.where}/index.ts`)
  return hookFiles === "directory" ? directoryHandler(hook) : entryHandler(hook)
}

/** A hook as Supatype Cloud takes it: its index.ts alone, refused when it needs anything beside it. */
function entryHandler(hook: HookDir): HookHandlerUpload {
  const extra = readdirSync(hook.dir)
    .filter((file) => file !== "index.ts")
    .filter((file) => statSync(join(hook.dir, file)).isFile() || !file.startsWith("."))
  if (extra.length > 0) {
    throw new Error(
      `Hook "${hook.name}" has more than one file (${extra.join(", ")}).\n` +
        "Supatype Cloud serves each hook as its one module, so the others would not be uploaded and " +
        `the hook would fail to import.\nMove what it needs into ${hook.where}/index.ts, or import it ` +
        "by package or URL (npm:, jsr:, https:).",
    )
  }
  const source = readFileSync(join(hook.dir, "index.ts"), "utf8")
  // `../_supatype/hooks.ts` cannot survive flattening, and it is the specifier our own scaffold
  // writes, so it is rewritten (@supatype/shared); any other relative import is refused.
  const unsupported = relativeSpecifiers(source).filter((s) => s !== ADAPTER_IMPORT && s !== FLATTENED_ADAPTER_IMPORT)
  if (unsupported.length > 0) {
    throw new Error(
      `Hook "${hook.name}" imports ${unsupported.join(", ")}, which Supatype Cloud cannot resolve: it ` +
        `serves each hook as its one module.\nOnly the generated ${ADAPTER_IMPORT} survives upload; ` +
        "move the rest into index.ts, or import it by package or URL (npm:, jsr:, https:).",
    )
  }
  return { name: hook.name, source: flattenHookSource(source) }
}

/**
 * A hook as a server takes it: every file of its directory the worker loads, written back as the
 * project keeps it, plus the project files it imports from outside the directory, packed under
 * `_outside/` with the specifiers pointed at them ({@link packHookFiles}). The generated adapter
 * beside the directory is sent with every deploy and left as it is.
 */
function directoryHandler(hook: HookDir): HookHandlerUpload {
  const files = packHookFiles(hook, readWorkerFiles(hook.dir))
  return { name: hook.name, source: flattenHookSource(files["index.ts"] ?? ""), files }
}

/** The generated adapter as a handler-shaped entry, so it travels with them. */
export function adapterEntry(module: string): { name: string; source: string } {
  return { name: ADAPTER_NAME, source: module }
}

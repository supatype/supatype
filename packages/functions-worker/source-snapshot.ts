/**
 * The function sources a worker read when it started, by normalized path.
 *
 * A deployment can replace the files mounted under the functions root while an old pod is still
 * running. Isolates load their code lazily, on their first call, so a copy started later would read
 * the new files beside copies running the old ones. Reading the sources once at start and loading
 * every isolate from this snapshot keeps all copies in a worker on the code it started with; a new
 * deployment starts a new worker with a new snapshot.
 *
 * Only files under the functions and hooks roots are snapshotted. The roots can be Kubernetes
 * ConfigMap volumes, where entries are symlinks through `..data` to a timestamped directory, so
 * links are followed only while they stay inside the root. Hidden entries are skipped, which keeps
 * env files out of the snapshot that is handed to each isolate.
 */
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs"
import type { Dirent } from "node:fs"
import * as nodeModule from "node:module"
import { extname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export type FunctionSourceSnapshot = Readonly<Record<string, string>>

/** File types served from the snapshot. TSX is left on disk: the hook parses its source as JavaScript. */
const SOURCE_EXTENSIONS = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs", ".json"])
const TYPESCRIPT_EXTENSIONS = new Set([".ts", ".mts", ".cts"])

/** The key a snapshot uses for a filesystem path, on every platform. */
function snapshotKey(path: string): string {
  const normalized = path.replaceAll("\\", "/")
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized
}

function isInside(root: string, path: string): boolean {
  return path === root || path.startsWith(`${root}/`)
}

function captureFile(path: string, sources: Record<string, string>): void {
  const ext = extname(path).toLowerCase()
  if (!SOURCE_EXTENSIONS.has(ext)) return
  const key = snapshotKey(path)
  if (key in sources) return
  try {
    const text = readFileSync(path, "utf8")
    sources[key] = TYPESCRIPT_EXTENSIONS.has(ext)
      ? nodeModule.stripTypeScriptTypes(text, { mode: "transform" })
      : text
  } catch {
    // A file that vanished, cannot be read or does not parse is left on disk, where loading reports it.
  }
}

function walk(dir: string, realRoot: string, visiting: Set<string>, sources: Record<string, string>): void {
  let entries: Dirent[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue
    const path = join(dir, entry.name)
    let real: string
    try {
      real = snapshotKey(realpathSync(path))
    } catch {
      continue
    }
    if (!isInside(realRoot, real)) continue
    let isDirectory: boolean
    let isFile: boolean
    try {
      const info = statSync(path)
      isDirectory = info.isDirectory()
      isFile = info.isFile()
    } catch {
      continue
    }
    if (isDirectory) {
      if (visiting.has(real)) continue
      visiting.add(real)
      walk(path, realRoot, visiting, sources)
      visiting.delete(real)
    } else if (isFile) captureFile(path, sources)
  }
}

/** Reads every importable source under `roots` into one snapshot, keyed by normalized path. */
export function captureFunctionSources(roots: readonly string[]): FunctionSourceSnapshot {
  const sources: Record<string, string> = {}
  // Node's synchronous loader hooks and TypeScript transform arrived together; an older runtime
  // leaves the worker loading from disk as it did before.
  if (typeof nodeModule.registerHooks !== "function" || typeof nodeModule.stripTypeScriptTypes !== "function") return sources
  for (const input of roots) {
    if (input === "") continue
    const root = resolve(input)
    let realRoot: string
    try {
      realRoot = snapshotKey(realpathSync(root))
    } catch {
      continue
    }
    walk(root, realRoot, new Set(), sources)
  }
  return sources
}

function formatOf(path: string): "module" | "json" {
  return extname(path).toLowerCase() === ".json" ? "json" : "module"
}

/**
 * Serves the snapshot to a module loader, so an isolate that imports a source path gets the text
 * the worker captured at start, not whatever is on disk now.
 */
export function installSourceSnapshot(snapshot: FunctionSourceSnapshot): void {
  if (Object.keys(snapshot).length === 0) return
  if (typeof nodeModule.registerHooks !== "function") return
  nodeModule.registerHooks({
    load(url, context, next) {
      if (url.startsWith("file:")) {
        let key: string | undefined
        try {
          key = snapshotKey(fileURLToPath(url))
        } catch {
          key = undefined
        }
        if (key !== undefined) {
          const source = snapshot[key]
          if (source !== undefined) return { format: formatOf(key), source, shortCircuit: true }
        }
      }
      return next(url, context)
    },
  })
}

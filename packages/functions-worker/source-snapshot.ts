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
 *
 * CommonJS files keep their CommonJS format, so `module`, `exports` and `require` still work. JSX
 * and TSX files cannot be transformed by `stripTypeScriptTypes`, so their raw text is kept and a
 * load is allowed only while the file on disk still matches it; a changed JSX or TSX file is refused
 * rather than loaded changed or loaded as JavaScript. Any file under a root that is not in the
 * snapshot is refused, so an isolate never mixes snapshot code with disk code. A file missing from
 * disk reports module not found, and a path the runtime denies reading keeps its read denial.
 * Files outside the roots (a shared module elsewhere in the project, for instance) are left to the
 * runtime.
 */
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs"
import type { Dirent } from "node:fs"
import * as nodeModule from "node:module"
import { extname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

/** Total source bytes kept in one worker snapshot. Each isolate receives a copy. */
export const MAX_SOURCE_SNAPSHOT_BYTES = 16 * 1024 * 1024
/** Most captured source files in one worker snapshot. */
export const MAX_SOURCE_SNAPSHOT_FILES = 4096
/**
 * Most failure reasons kept in one worker snapshot. Files past the bound are still refused on load as
 * uncaptured; only their specific reason is omitted, so the failures map cannot grow without limit.
 */
export const MAX_SOURCE_SNAPSHOT_FAILURES = 256

export type SourceFormat = "module" | "commonjs" | "json"

export interface FunctionSourceSnapshot {
  /** Sources served to a module loader, keyed by normalized path. */
  readonly sources: Readonly<Record<string, string>>
  /** Module format for each entry of `sources`. */
  readonly formats: Readonly<Record<string, SourceFormat>>
  /** Raw JSX/TSX sources whose disk copy must still match before the runtime transforms them. */
  readonly verified: Readonly<Record<string, string>>
  /** Files under a root that could not be captured, with the reason. */
  readonly failures: Readonly<Record<string, string>>
  /** Normalized roots whose files are governed by this snapshot. */
  readonly roots: readonly string[]
  /** Files captured into `sources` or `verified`. */
  readonly files: number
  /** Bytes captured into `sources` or `verified`. */
  readonly bytes: number
  /** Set when the runtime cannot install the loader hook, so the snapshot is inactive. */
  readonly unavailable?: string
}

export const EMPTY_SOURCE_SNAPSHOT: FunctionSourceSnapshot = {
  sources: {},
  formats: {},
  verified: {},
  failures: {},
  roots: [],
  files: 0,
  bytes: 0,
}

export interface CaptureSourceOptions {
  maxBytes?: number
  maxFiles?: number
  maxFailures?: number
}

const TYPESCRIPT_EXTENSIONS = new Set([".ts", ".mts", ".cts"])
const VERIFY_EXTENSIONS = new Set([".tsx", ".jsx"])
const BINARY_EXTENSIONS = new Set([
  ".wasm", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff", ".woff2", ".ttf", ".otf",
  ".eot", ".pdf", ".zip", ".gz", ".tar", ".br", ".mp4", ".mp3", ".wav", ".ogg", ".webm", ".node",
  ".so", ".dll", ".dylib", ".exe",
])
const encoder = new TextEncoder()

/** The key a snapshot uses for a filesystem path, on every platform. */
function snapshotKey(path: string): string {
  const normalized = path.replaceAll("\\", "/")
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized
}

function isInside(root: string, path: string): boolean {
  return path === root || path.startsWith(`${root}/`)
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function fsErrorCode(err: unknown): string | undefined {
  if (typeof err !== "object" || err === null) return undefined
  const code: unknown = Reflect.get(err, "code")
  return typeof code === "string" ? code : undefined
}

function isPermissionDenied(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  return err.name === "NotCapable" || err.name === "PermissionDenied" || /Requires (read|write) access/.test(err.message)
}

function isMissingFile(err: unknown): boolean {
  const code = fsErrorCode(err)
  return code === "ENOENT" || code === "ENOTDIR"
}

/**
 * An error whose message a loader hook gives as it is. Deno prefixes an Error's name to what a hook
 * throws, so an unnamed error keeps the runtime's own text.
 */
function hookError(message: string): Error {
  const err = new Error(message)
  err.name = ""
  return err
}

interface Capture {
  sources: Record<string, string>
  formats: Record<string, SourceFormat>
  verified: Record<string, string>
  failures: Record<string, string>
  roots: string[]
  seen: Set<string>
  files: number
  bytes: number
  failed: number
  maxBytes: number
  maxFiles: number
  maxFailures: number
}

function fail(capture: Capture, path: string, reason: string): void {
  const key = snapshotKey(path)
  if (key in capture.failures || capture.failed >= capture.maxFailures) return
  capture.failures[key] = reason
  capture.failed++
}

function addCaptured(capture: Capture, key: string, text: string, bytes: number, kind: "source" | "verified"): void {
  if (capture.files + 1 > capture.maxFiles) {
    throw new Error(`source snapshot has more than ${capture.maxFiles} file(s)`)
  }
  if (capture.bytes + bytes > capture.maxBytes) {
    throw new Error(`source snapshot exceeds ${capture.maxBytes} bytes (at ${key})`)
  }
  capture.files++
  capture.bytes += bytes
  if (kind === "verified") capture.verified[key] = text
  else capture.sources[key] = text
}

function captureFile(path: string, size: number, capture: Capture): void {
  const key = snapshotKey(path)
  if (capture.seen.has(key)) return
  capture.seen.add(key)
  const ext = extname(path).toLowerCase()
  if (BINARY_EXTENSIONS.has(ext)) {
    fail(capture, path, `unsupported binary file (${ext})`)
    return
  }
  if (capture.bytes + size > capture.maxBytes) {
    throw new Error(`source snapshot exceeds ${capture.maxBytes} bytes (at ${key})`)
  }
  let text: string
  try {
    text = readFileSync(path, "utf8")
  } catch (err) {
    fail(capture, path, `could not be read: ${errorMessage(err)}`)
    return
  }
  const bytes = encoder.encode(text).length
  if (VERIFY_EXTENSIONS.has(ext)) {
    addCaptured(capture, key, text, bytes, "verified")
    return
  }
  if (TYPESCRIPT_EXTENSIONS.has(ext)) {
    try {
      text = nodeModule.stripTypeScriptTypes(text, { mode: "transform" })
    } catch (err) {
      fail(capture, path, `could not parse TypeScript: ${errorMessage(err)}`)
      return
    }
  }
  addCaptured(capture, key, text, bytes, "source")
  capture.formats[key] = ext === ".cts" || ext === ".cjs" ? "commonjs" : ext === ".json" ? "json" : "module"
}

function walk(dir: string, realRoot: string, visiting: Set<string>, capture: Capture): void {
  let entries: Dirent[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch (err) {
    fail(capture, dir, `could not be read: ${errorMessage(err)}`)
    return
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue
    const path = join(dir, entry.name)
    let real: string
    try {
      real = snapshotKey(realpathSync(path))
    } catch (err) {
      fail(capture, path, `could not be read: ${errorMessage(err)}`)
      continue
    }
    if (!isInside(realRoot, real)) {
      fail(capture, path, "link resolves outside the snapshot root")
      continue
    }
    let isDirectory: boolean
    let isFile: boolean
    let size: number
    try {
      const info = statSync(path)
      isDirectory = info.isDirectory()
      isFile = info.isFile()
      size = info.size
    } catch (err) {
      fail(capture, path, `could not be read: ${errorMessage(err)}`)
      continue
    }
    if (isDirectory) {
      if (visiting.has(real)) continue
      visiting.add(real)
      walk(path, realRoot, visiting, capture)
      visiting.delete(real)
    } else if (isFile) captureFile(path, size, capture)
  }
}

/** Reads every importable source under `roots` into one snapshot, keyed by normalized path. */
export function captureFunctionSources(
  roots: readonly string[],
  options: CaptureSourceOptions = {},
): FunctionSourceSnapshot {
  // Node's synchronous loader hooks and TypeScript transform arrived together; an older runtime
  // leaves the worker loading from disk, which the worker reports.
  if (typeof nodeModule.registerHooks !== "function" || typeof nodeModule.stripTypeScriptTypes !== "function") {
    return { ...EMPTY_SOURCE_SNAPSHOT, unavailable: "node:module.registerHooks and stripTypeScriptTypes are unavailable" }
  }
  const capture: Capture = {
    sources: {},
    formats: {},
    verified: {},
    failures: {},
    roots: [],
    seen: new Set(),
    files: 0,
    bytes: 0,
    failed: 0,
    maxBytes: options.maxBytes ?? MAX_SOURCE_SNAPSHOT_BYTES,
    maxFiles: options.maxFiles ?? MAX_SOURCE_SNAPSHOT_FILES,
    maxFailures: options.maxFailures ?? MAX_SOURCE_SNAPSHOT_FAILURES,
  }
  for (const input of roots) {
    if (input === "") continue
    const root = snapshotKey(resolve(input))
    if (capture.roots.includes(root)) continue
    capture.roots.push(root)
    let realRoot: string
    try {
      realRoot = snapshotKey(realpathSync(root))
    } catch {
      continue
    }
    walk(root, realRoot, new Set(), capture)
  }
  return {
    sources: capture.sources,
    formats: capture.formats,
    verified: capture.verified,
    failures: capture.failures,
    roots: capture.roots,
    files: capture.files,
    bytes: capture.bytes,
  }
}

function underRoots(roots: readonly string[], key: string): boolean {
  return roots.some((root) => isInside(root, key))
}

/**
 * Serves the snapshot to a module loader, so an isolate that imports a source path gets the text
 * the worker captured at start, not whatever is on disk now.
 */
export function installSourceSnapshot(snapshot: FunctionSourceSnapshot): void {
  if (snapshot.unavailable !== undefined) return
  if (snapshot.roots.length === 0 && Object.keys(snapshot.failures).length === 0) return
  if (typeof nodeModule.registerHooks !== "function") return
  nodeModule.registerHooks({
    load(url, context, next) {
      if (!url.startsWith("file:")) return next(url, context)
      let nativePath: string
      try {
        nativePath = fileURLToPath(url)
      } catch {
        return next(url, context)
      }
      const key = snapshotKey(nativePath)
      if (!underRoots(snapshot.roots, key)) return next(url, context)
      const source = snapshot.sources[key]
      if (source !== undefined) {
        return { format: snapshot.formats[key] ?? "module", source, shortCircuit: true }
      }
      const verified = snapshot.verified[key]
      if (verified !== undefined) {
        let current: string
        try {
          current = readFileSync(nativePath, "utf8")
        } catch (err) {
          throw new Error(`Source snapshot: ${key} could not be read: ${errorMessage(err)}`)
        }
        if (current !== verified) {
          throw new Error(`Source snapshot: ${key} changed after the worker started`)
        }
        return next(url, context)
      }
      // Not in the snapshot: what the disk says now tells a missing file and a path denied by the
      // runtime apart from a file that appeared or changed under the root.
      try {
        statSync(nativePath)
      } catch (err) {
        if (isPermissionDenied(err)) throw hookError(errorMessage(err))
        if (isMissingFile(err)) throw hookError(`Module not found "${url}".`)
        throw hookError(errorMessage(err))
      }
      const failure = snapshot.failures[key]
      if (failure !== undefined) {
        throw new Error(`Source snapshot: ${key} was not captured: ${failure}`)
      }
      throw new Error(`Source snapshot: ${key} is under a functions root but was not captured at worker start`)
    },
  })
}

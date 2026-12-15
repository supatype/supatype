/**
 * Packing a site's source into the deterministic gzipped tar the Cloud build runner stores.
 *
 * The archive holds regular files only, sorted by relative POSIX path, with zeroed mtimes and
 * fixed permissions so the same tree always produces the same bytes and sha256. Directory and file
 * exclusions match the shared Phase 15.8 source snapshot contract.
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { gzipSync } from "node:zlib"

export const MAX_SITE_SOURCE_FILES = 2000
export const MAX_SITE_SOURCE_BYTES = 20 * 1024 * 1024
const MAX_TAR_PATH_BYTES = 255
const BLOCK = 512
const EXCLUDED_DIRS = new Set(["node_modules", ".git", "dist", ".next", ".svelte-kit", ".astro", ".supatype"])
const FORBIDDEN_SEGMENTS = new Set(["node_modules", ".git", ".supatype"])

export interface SiteSourceFile {
  path: string
  content: Buffer
}

export interface PackSiteSourceOptions {
  maxFiles?: number
  maxCompressedBytes?: number
  gzipLevel?: number
}

export interface PackedSiteSource {
  gz: Buffer
  files: SiteSourceFile[]
  uncompressedBytes: number
}

/** Why a relative path is not allowed in a site source archive, or undefined when it is allowed. */
export function sourcePathProblem(path: string): string | undefined {
  if (path.length === 0) return "is empty"
  if (path.includes("\0")) return "contains a NUL byte"
  if (path.includes("\\")) return "must use POSIX separators"
  if (path.startsWith("/")) return "must be relative"
  if (/^[A-Za-z]:/.test(path)) return "must not start with a drive letter"
  if (path.includes(":")) return "must not contain a colon"
  if (Buffer.byteLength(path, "utf8") > MAX_TAR_PATH_BYTES) return `is longer than ${MAX_TAR_PATH_BYTES} bytes`
  const segments = path.split("/")
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return "must be a normalised relative path with no empty, . or .. segments"
  }
  const forbidden = segments.find((segment) => FORBIDDEN_SEGMENTS.has(segment) || segment.startsWith(".env"))
  if (forbidden !== undefined) return `contains excluded path segment ${JSON.stringify(forbidden)}`
  return undefined
}

function assertSourcePath(path: string): void {
  const problem = sourcePathProblem(path)
  if (problem !== undefined) throw new Error(`Site source path ${JSON.stringify(path)} ${problem}.`)
}

function splitUstarName(path: string): { name: string; prefix: string } {
  if (Buffer.byteLength(path, "utf8") <= 100) return { name: path, prefix: "" }
  for (let at = path.length - 1; at > 0; at--) {
    if (path[at] !== "/") continue
    const prefix = path.slice(0, at)
    const name = path.slice(at + 1)
    if (Buffer.byteLength(prefix, "utf8") <= 155 && Buffer.byteLength(name, "utf8") <= 100) return { name, prefix }
  }
  throw new Error(`Site source path ${JSON.stringify(path)} is too long for a ustar header.`)
}

function writeAscii(header: Buffer, offset: number, length: number, value: string): void {
  header.write(value.slice(0, length), offset, length, "ascii")
}

function tarHeader(path: string, size: number): Buffer {
  const header = Buffer.alloc(BLOCK)
  const { name, prefix } = splitUstarName(path)
  header.write(name, 0, 100, "utf8")
  writeAscii(header, 100, 8, "0000644\0")
  writeAscii(header, 108, 8, "0000000\0")
  writeAscii(header, 116, 8, "0000000\0")
  writeAscii(header, 124, 12, `${size.toString(8).padStart(11, "0")}\0`)
  writeAscii(header, 136, 12, "00000000000\0")
  header.fill(0x20, 148, 156)
  writeAscii(header, 156, 1, "0")
  writeAscii(header, 257, 6, "ustar\0")
  writeAscii(header, 263, 2, "00")
  if (prefix !== "") header.write(prefix, 345, 155, "utf8")
  let sum = 0
  for (const byte of header) sum += byte
  writeAscii(header, 148, 8, `${sum.toString(8).padStart(6, "0")}\0 `)
  return header
}

function padded(content: Buffer): Buffer {
  const rest = content.length % BLOCK
  return rest === 0 ? content : Buffer.concat([content, Buffer.alloc(BLOCK - rest)])
}

function comparePaths(a: SiteSourceFile, b: SiteSourceFile): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0
}

function sourceBlocks(files: readonly SiteSourceFile[]): { blocks: Buffer[]; uncompressedBytes: number } {
  const blocks: Buffer[] = []
  const seen = new Set<string>()
  let uncompressedBytes = 0
  for (const file of files) {
    assertSourcePath(file.path)
    if (seen.has(file.path)) throw new Error(`Site source has two files at ${JSON.stringify(file.path)}.`)
    seen.add(file.path)
    if (file.content.length > 0o77777777777) throw new Error(`Site source file ${JSON.stringify(file.path)} is too large for a ustar header.`)
    blocks.push(tarHeader(file.path, file.content.length), padded(file.content))
    uncompressedBytes += file.content.length
  }
  return { blocks, uncompressedBytes }
}

/** Pack and gzip `files` with stable ordering, metadata and limits. */
export function packSiteSource(files: readonly SiteSourceFile[], opts: PackSiteSourceOptions = {}): PackedSiteSource {
  const maxFiles = opts.maxFiles ?? MAX_SITE_SOURCE_FILES
  const maxCompressedBytes = opts.maxCompressedBytes ?? MAX_SITE_SOURCE_BYTES
  if (files.length > maxFiles) throw new Error(`Site source has ${files.length} files, more than the limit of ${maxFiles}.`)
  const sorted = [...files].sort(comparePaths)
  const { blocks, uncompressedBytes } = sourceBlocks(sorted)
  const gz = gzipSync(Buffer.concat([...blocks, Buffer.alloc(BLOCK * 2)]), { level: opts.gzipLevel ?? 9 })
  if (gz.length > maxCompressedBytes) {
    throw new Error(`Site source is ${(gz.length / 1024).toFixed(0)} KiB compressed, more than the limit of ${maxCompressedBytes} bytes.`)
  }
  return { gz, files: sorted, uncompressedBytes }
}

function isExcludedFile(name: string): boolean {
  return name.startsWith(".env")
}

function visitSourceDir(root: string, relDir: string, out: SiteSourceFile[], maxFiles: number): void {
  const dir = relDir === "" ? root : join(root, relDir)
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${relDir === "" ? "" : `${relDir}/`}${entry.name}`.normalize("NFC")
    if (entry.isSymbolicLink()) throw new Error(`Site source contains a symbolic link, which is not allowed: ${rel}`)
    if (entry.isDirectory()) {
      if (!EXCLUDED_DIRS.has(entry.name) && !isExcludedFile(entry.name)) visitSourceDir(root, rel, out, maxFiles)
      continue
    }
    if (!entry.isFile()) throw new Error(`Site source contains a special file, which is not allowed: ${rel}`)
    if (isExcludedFile(entry.name)) continue
    const fullPath = join(dir, entry.name)
    if (lstatSync(fullPath).nlink > 1) throw new Error(`Site source contains a hard link, which is not allowed: ${rel}`)
    assertSourcePath(rel)
    out.push({ path: rel, content: readFileSync(fullPath) })
    if (out.length > maxFiles) throw new Error(`Site source has more than the limit of ${maxFiles} files.`)
  }
}

/** Every included file under `root`, with relative POSIX paths. */
export function collectSiteSourceFiles(root: string, maxFiles: number = MAX_SITE_SOURCE_FILES): SiteSourceFile[] {
  const out: SiteSourceFile[] = []
  visitSourceDir(root, "", out, maxFiles)
  return out.sort(comparePaths)
}

/** Collect and pack the site source under `root`. */
export function packSiteSourceDir(root: string, opts: PackSiteSourceOptions = {}): PackedSiteSource {
  return packSiteSource(collectSiteSourceFiles(root, opts.maxFiles), opts)
}

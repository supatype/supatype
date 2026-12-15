/**
 * Reading a source snapshot: a gzipped tar of regular files only, with the path rules of the shared
 * phase 7 contract. Links, special files, traversal names and protected folders are refused before
 * anything is written.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { gunzipSync } from "node:zlib"
import { resolveInside } from "@supatype/shared"

export const MAX_SOURCE_BYTES = 20 * 1024 * 1024
export const MAX_SOURCE_FILES = 2000
export const MAX_UNPACKED_SOURCE_BYTES = 100 * 1024 * 1024
export const MAX_SOURCE_FILE_BYTES = 25 * 1024 * 1024
const MAX_PATH_BYTES = 1024
const BLOCK = 512

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/u

export interface SourceFile {
  path: string
  data: Buffer
}

export type SourceArchiveResult = { ok: true; files: SourceFile[] } | { ok: false; error: string }

function segmentProblem(segment: string): string | null {
  if (segment === "" || segment === "." || segment === "..") return "has an empty or dot segment"
  const lower = segment.toLowerCase()
  if (lower === ".env" || lower.startsWith(".env.") || lower.startsWith(".env-")) return "names a .env file"
  if (lower === ".git" || lower === "node_modules" || lower === ".supatype") return `is under ${segment}/`
  return null
}

/** Checks one source path and returns its NFC form, or why it is refused. Pure. */
export function validateSourcePath(path: string): { ok: true; path: string } | { ok: false; reason: string } {
  if (path === "") return { ok: false, reason: "path is empty" }
  if (LONE_SURROGATE.test(path)) return { ok: false, reason: "path is not valid Unicode" }
  if (CONTROL.test(path)) return { ok: false, reason: "path has a control character" }
  if (path.includes("\\") || path.startsWith("/")) return { ok: false, reason: "path must be relative POSIX" }
  if (/^[A-Za-z]:/.test(path)) return { ok: false, reason: "path is absolute" }
  const nfc = path.normalize("NFC")
  if (Buffer.byteLength(nfc, "utf8") > MAX_PATH_BYTES) return { ok: false, reason: "path is over 1024 bytes" }
  for (const segment of nfc.split("/")) {
    const problem = segmentProblem(segment)
    if (problem !== null) return { ok: false, reason: `path ${problem}` }
  }
  return { ok: true, path: nfc }
}

function parseOctal(field: Buffer): number {
  const text = field.toString("ascii").replace(/\0.*$/, "").trim()
  if (text === "") return 0
  if (!/^[0-7]+$/.test(text)) throw new Error("invalid tar number")
  return parseInt(text, 8)
}

function checksumOk(header: Buffer): boolean {
  let sum = 0
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : (header[i] ?? 0)
  return sum === parseOctal(header.subarray(148, 156))
}

function cString(bytes: Buffer): string {
  const end = bytes.indexOf(0)
  return bytes.toString("utf8", 0, end === -1 ? bytes.length : end)
}

function headerPath(header: Buffer): string {
  const name = cString(header.subarray(0, 100))
  const ustar = header.subarray(257, 262).toString("latin1") === "ustar"
  const prefix = ustar ? cString(header.subarray(345, 500)) : ""
  return prefix === "" ? name : `${prefix}/${name}`
}

function paxPath(data: Buffer): string | undefined {
  let path: string | undefined
  for (let offset = 0; offset < data.length; ) {
    const space = data.indexOf(0x20, offset)
    const length = parseInt(data.toString("latin1", offset, space), 10)
    if (space === -1 || !Number.isFinite(length) || length <= 0) break
    const record = data.toString("utf8", space + 1, offset + length - 1)
    const equals = record.indexOf("=")
    if (record.slice(0, equals) === "path") path = record.slice(equals + 1)
    offset += length
  }
  return path
}

interface TarEntry {
  path: string
  kind: "file" | "directory"
  data: Buffer
}

function checkedHeader(header: Buffer): { path: string; type: string; size: number } {
  if (!checksumOk(header)) throw new Error("tar header checksum does not match")
  const size = parseOctal(header.subarray(124, 136))
  return { path: headerPath(header), type: String.fromCharCode(header[156] ?? 0), size }
}

function entryKind(type: string, path: string): TarEntry["kind"] | "meta" {
  if (type === "x" || type === "g" || type === "L") return "meta"
  if (type === "5") return "directory"
  if (type === "0" || type === "\0") return "file"
  throw new Error(`${path}: links and special files are not allowed`)
}

function checkedSourcePathOrThrow(path: string): string {
  const checked = validateSourcePath(path)
  if (!checked.ok) throw new Error(`${path}: ${checked.reason}`)
  return checked.path
}

interface TarState {
  raw: Buffer
  files: SourceFile[]
  seen: Set<string>
  nextPath: string | undefined
  total: number
}

function takeEntryPath(state: TarState, headerPath: string): string {
  const path = checkedSourcePathOrThrow(state.nextPath ?? headerPath)
  state.nextPath = undefined
  return path
}

function addTarFile(state: TarState, entryPath: string, data: Buffer, size: number): void {
  const path = takeEntryPath(state, entryPath)
  if (state.seen.has(path)) throw new Error(`${path}: path appears twice`)
  if (size > MAX_SOURCE_FILE_BYTES) throw new Error(`${path}: file is too large`)
  if (state.files.length >= MAX_SOURCE_FILES) throw new Error(`source archive holds more than ${MAX_SOURCE_FILES} files`)
  state.total += size
  if (state.total > MAX_UNPACKED_SOURCE_BYTES) throw new Error("source archive is too large unpacked")
  state.seen.add(path)
  state.files.push({ path, data: Buffer.from(data) })
}

function addTarDirectory(state: TarState, entryPath: string, size: number): void {
  const path = takeEntryPath(state, entryPath)
  if (size !== 0) throw new Error(`${path}: directory entry has a size`)
}

function readTarMeta(state: TarState, type: string, data: Buffer): void {
  if (type === "x") state.nextPath = paxPath(data) ?? state.nextPath
  else if (type === "L") state.nextPath = cString(data)
}

function nextTarOffset(state: TarState, at: number, header: Buffer): number {
  const entry = checkedHeader(header)
  const start = at + BLOCK
  const end = start + entry.size
  if (end > state.raw.length) throw new Error("source archive is truncated")
  const data = state.raw.subarray(start, end)
  const kind = entryKind(entry.type, entry.path)
  if (kind === "meta") readTarMeta(state, entry.type, data)
  else if (kind === "file") addTarFile(state, entry.path, data, entry.size)
  else addTarDirectory(state, entry.path, entry.size)
  return start + Math.ceil(entry.size / BLOCK) * BLOCK
}

function readTar(raw: Buffer): SourceFile[] {
  const state: TarState = { raw, files: [], seen: new Set(), nextPath: undefined, total: 0 }
  for (let at = 0; at + BLOCK <= raw.length; ) {
    const header = raw.subarray(at, at + BLOCK)
    if (header.every((byte) => byte === 0)) break
    at = nextTarOffset(state, at, header)
  }
  return state.files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** Parses and validates a gzipped tar source archive without writing anything. Pure. */
export function unpackSourceTar(gz: Buffer): SourceArchiveResult {
  if (gz.length > MAX_SOURCE_BYTES) return { ok: false, error: `source archive is over ${MAX_SOURCE_BYTES} bytes` }
  let raw: Buffer
  try {
    raw = gunzipSync(gz, { maxOutputLength: MAX_UNPACKED_SOURCE_BYTES })
  } catch {
    return { ok: false, error: "source archive is not a valid gzip stream or is too large" }
  }
  try {
    return { ok: true, files: readTar(raw) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "invalid source archive" }
  }
}

/** Where `path` is written under `rootDir`, or undefined when the couple of checks refuse it. */
export function sourceFileTarget(rootDir: string, path: string): string | undefined {
  const checked = validateSourcePath(path)
  return checked.ok ? resolveInside(rootDir, checked.path) : undefined
}

function writeSourceFile(rootDir: string, file: SourceFile): void {
  const target = sourceFileTarget(rootDir, file.path)
  if (target === undefined) throw new Error(`${file.path}: path escapes the source directory`)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, file.data, { mode: 0o644 })
}

/** Unpacks and validates `gz` into the fresh `rootDir`, returning the files written. */
export function extractSourceArchive(gz: Buffer, rootDir: string): SourceFile[] {
  const result = unpackSourceTar(gz)
  if (!result.ok) throw new Error(result.error)
  mkdirSync(rootDir, { recursive: true })
  for (const file of result.files) writeSourceFile(rootDir, file)
  return result.files
}

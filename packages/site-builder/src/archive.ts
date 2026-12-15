/**
 * Packing a finished build's output directory as a deterministic gzipped tar for Cloud's output
 * upload route. Only regular files are packed; symlinks and special files are refused, and paths
 * are relative POSIX, sorted, with zero mtime and fixed modes, like a source snapshot.
 */
import { lstatSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { gzipSync } from "node:zlib"

const BLOCK = 512

export interface OutputArchiveFile {
  path: string
  data: Buffer
}

function readTree(root: string, prefix: string, files: OutputArchiveFile[]): void {
  for (const name of readdirSync(root)) {
    const full = join(root, name)
    const stats = lstatSync(full)
    const path = prefix === "" ? name : `${prefix}/${name}`
    if (stats.isSymbolicLink()) throw new Error(`${path}: build output may not contain symlinks`)
    if (stats.isDirectory()) {
      readTree(full, path, files)
      continue
    }
    if (!stats.isFile()) throw new Error(`${path}: build output holds a special file`)
    files.push({ path, data: readFileSync(full) })
  }
}

/** Every regular file under `root`, in path order. Throws on a symlink or special file. */
export function readOutputTree(root: string): OutputArchiveFile[] {
  const files: OutputArchiveFile[] = []
  readTree(root, "", files)
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

function splitPath(path: string): { name: string; prefix: string } {
  if (Buffer.byteLength(path, "utf8") <= 100) return { name: path, prefix: "" }
  const cut = path.lastIndexOf("/", path.length - 1)
  if (cut <= 0) throw new Error(`${path}: path cannot be stored in a tar header`)
  const prefix = path.slice(0, cut)
  const name = path.slice(cut + 1)
  if (Buffer.byteLength(prefix, "utf8") > 155 || Buffer.byteLength(name, "utf8") > 100) {
    throw new Error(`${path}: path cannot be stored in a tar header`)
  }
  return { name, prefix }
}

function octal(value: number, length: number): string {
  return `${value.toString(8).padStart(length - 1, "0")}\0`
}

function headerOf(file: OutputArchiveFile): Buffer {
  const header = Buffer.alloc(BLOCK)
  const { name, prefix } = splitPath(file.path)
  header.write(name, 0, 100, "utf8")
  header.write(octal(0o644, 8), 100, 8, "ascii")
  header.write(octal(0, 8), 108, 8, "ascii")
  header.write(octal(0, 8), 116, 8, "ascii")
  header.write(octal(file.data.length, 12), 124, 12, "ascii")
  header.write(octal(0, 12), 136, 12, "ascii")
  header.fill(0x20, 148, 156)
  header.write("0", 156, 1, "ascii")
  header.write("ustar\0", 257, 6, "ascii")
  header.write("00", 263, 2, "ascii")
  header.write(prefix, 345, 155, "utf8")
  let checksum = 0
  for (const byte of header) checksum += byte
  header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii")
  return header
}

function padded(data: Buffer): Buffer {
  const remainder = data.length % BLOCK
  return remainder === 0 ? data : Buffer.concat([data, Buffer.alloc(BLOCK - remainder)])
}

/** The gzipped tar of every file under `root`. */
export function createOutputArchive(root: string): Buffer {
  const body = Buffer.concat(readOutputTree(root).flatMap((file) => [headerOf(file), padded(file.data)]))
  return gzipSync(Buffer.concat([body, Buffer.alloc(BLOCK * 2)]), { level: 9 })
}

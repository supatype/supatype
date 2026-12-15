import { gzipSync } from "node:zlib"

export interface TestTarEntry {
  path: string
  kind?: "file" | "directory" | "symlink" | "hardlink" | "fifo" | "pax"
  data?: Buffer | string
  linkname?: string
}

const BLOCK = 512

function octal(value: number, length: number): string {
  return `${value.toString(8).padStart(length - 1, "0")}\0`
}

function splitPath(path: string): { name: string; prefix: string } {
  if (Buffer.byteLength(path, "utf8") <= 100) return { name: path, prefix: "" }
  const cut = path.lastIndexOf("/", path.length - 1)
  return { name: path.slice(cut + 1), prefix: path.slice(0, cut) }
}

function padded(data: Buffer): Buffer {
  const remainder = data.length % BLOCK
  return remainder === 0 ? data : Buffer.concat([data, Buffer.alloc(BLOCK - remainder)])
}

function typeFlag(kind: TestTarEntry["kind"]): string {
  if (kind === "directory") return "5"
  if (kind === "symlink") return "2"
  if (kind === "hardlink") return "1"
  if (kind === "fifo") return "6"
  if (kind === "pax") return "x"
  return "0"
}

function header(entry: TestTarEntry, data: Buffer): Buffer {
  const block = Buffer.alloc(BLOCK)
  const { name, prefix } = splitPath(entry.path)
  block.write(name, 0, 100, "utf8")
  block.write(octal(0o644, 8), 100, 8, "ascii")
  block.write(octal(0, 8), 108, 8, "ascii")
  block.write(octal(0, 8), 116, 8, "ascii")
  block.write(octal(data.length, 12), 124, 12, "ascii")
  block.write(octal(0, 12), 136, 12, "ascii")
  block.fill(0x20, 148, 156)
  block.write(typeFlag(entry.kind), 156, 1, "ascii")
  if (entry.linkname !== undefined) block.write(entry.linkname, 157, 100, "utf8")
  block.write("ustar\0", 257, 6, "ascii")
  block.write("00", 263, 2, "ascii")
  block.write(prefix, 345, 155, "utf8")
  let sum = 0
  for (const byte of block) sum += byte
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii")
  return block
}

function dataOf(entry: TestTarEntry): Buffer {
  if (entry.data === undefined) return Buffer.alloc(0)
  return typeof entry.data === "string" ? Buffer.from(entry.data, "utf8") : entry.data
}

export function tarGz(entries: readonly TestTarEntry[]): Buffer {
  const chunks: Buffer[] = []
  for (const entry of entries) {
    const data = dataOf(entry)
    chunks.push(header(entry, data), padded(data))
  }
  chunks.push(Buffer.alloc(BLOCK * 2))
  return gzipSync(Buffer.concat(chunks))
}

export function paxPathEntry(path: string): TestTarEntry {
  const record = ` path=${path}\n`
  let length = Buffer.byteLength(record, "utf8") + 1
  while (Buffer.byteLength(`${length}${record}`, "utf8") !== length) length += 1
  return { path: "PaxHeaders/entry", kind: "pax", data: `${length}${record}` }
}

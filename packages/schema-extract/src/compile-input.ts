/**
 * Where the compile entry reads its request from. Cloud's Job mounts it read-only as `--request-dir`:
 * gzipped JSON cut into `part-000`, `part-001`, ... (at most 16 parts of 512 KiB). A bare run reads
 * plain JSON from stdin instead.
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"

export const MAX_PARTS = 16
export const MAX_PART_BYTES = 512 * 1024

/** The directory named by `--request-dir <dir>` or `--request-dir=<dir>`, or undefined. */
export function requestDirFrom(args: readonly string[]): string | undefined {
  const index = args.findIndex((arg) => arg === "--request-dir" || arg.startsWith("--request-dir="))
  const arg = args[index]
  if (arg === undefined) return undefined
  return arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : args[index + 1]
}

/** The request parsed from the parts in `dir`, read in name order. Throws when they are not what Cloud writes. */
export function readRequestDir(dir: string): unknown {
  const names = readdirSync(dir).filter((name) => /^part-\d{3}$/.test(name)).sort()
  if (names.length === 0 || names.length > MAX_PARTS) throw new Error(`expected 1 to ${MAX_PARTS} parts in ${dir}`)
  const parts = names.map((name) => {
    if (statSync(join(dir, name)).size > MAX_PART_BYTES) throw new Error(`${name} is over ${MAX_PART_BYTES} bytes`)
    return readFileSync(join(dir, name))
  })
  return JSON.parse(gunzipSync(Buffer.concat(parts)).toString("utf8"))
}

/** The request for this run: the request directory when one is named, else plain JSON on stdin. */
export function readRequest(args: readonly string[]): unknown {
  const dir = requestDirFrom(args)
  return dir === undefined ? JSON.parse(readFileSync(0, "utf8")) : readRequestDir(dir)
}

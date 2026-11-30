import { createHash } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { spawnSync } from "node:child_process"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const script = join(import.meta.dirname, "../scripts/verify-macho-signature.mjs")

const PAGE_SIZE = 4096
const CODE_PAGES = 3
const CODE_LIMIT = PAGE_SIZE * CODE_PAGES
const SUPERBLOB_HEADER = 20
const CODE_DIRECTORY_HEADER = 88
const IDENT = "a.out\0"
const HASH_OFFSET = CODE_DIRECTORY_HEADER + IDENT.length
const SIGNATURE_LENGTH = SUPERBLOB_HEADER + HASH_OFFSET + CODE_PAGES * 32

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "macho-signature-"))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** The Mach-O header and one LC_CODE_SIGNATURE command reserving `reserved` bytes. */
function writeHeader(buf: Buffer, reserved: number): void {
  buf.writeUInt32LE(0xfeedfacf, 0)
  buf.writeUInt32LE(1, 16)
  buf.writeUInt32LE(16, 20)
  buf.writeUInt32LE(0x1d, 32)
  buf.writeUInt32LE(16, 36)
  buf.writeUInt32LE(CODE_LIMIT, 40)
  buf.writeUInt32LE(reserved, 44)
  buf.fill(0x5a, 48, CODE_LIMIT)
}

/** A superblob holding one SHA-256 CodeDirectory over the code pages, laid out as Bun does. */
function writeSignature(buf: Buffer): void {
  const sig = CODE_LIMIT
  buf.writeUInt32BE(0xfade0cc0, sig)
  buf.writeUInt32BE(SIGNATURE_LENGTH, sig + 4)
  buf.writeUInt32BE(1, sig + 8)
  buf.writeUInt32BE(SUPERBLOB_HEADER, sig + 16)
  const cd = sig + SUPERBLOB_HEADER
  buf.writeUInt32BE(0xfade0c02, cd)
  buf.writeUInt32BE(SIGNATURE_LENGTH - SUPERBLOB_HEADER, cd + 4)
  buf.writeUInt32BE(0x20400, cd + 8)
  buf.writeUInt32BE(HASH_OFFSET, cd + 16)
  buf.writeUInt32BE(CODE_DIRECTORY_HEADER, cd + 20)
  buf.writeUInt32BE(CODE_PAGES, cd + 28)
  buf.writeUInt32BE(CODE_LIMIT, cd + 32)
  buf[cd + 36] = 32
  buf[cd + 37] = 2
  buf[cd + 39] = 12
  buf.write(IDENT, cd + CODE_DIRECTORY_HEADER, "latin1")
  for (let page = 0; page < CODE_PAGES; page++) {
    const hash = createHash("sha256").update(buf.subarray(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)).digest()
    hash.copy(buf, cd + HASH_OFFSET + page * 32)
  }
}

/**
 * A signed executable. `reserved` below SIGNATURE_LENGTH reproduces the Bun 1.3.12 defect: the
 * load command reserves less space than the signature needs and the file ends there.
 */
function buildExecutable(reserved = SIGNATURE_LENGTH): Buffer {
  const full = Buffer.alloc(CODE_LIMIT + SIGNATURE_LENGTH)
  writeHeader(full, reserved)
  writeSignature(full)
  return full.subarray(0, CODE_LIMIT + reserved)
}

function verify(buf: Buffer): { status: number | null; output: string } {
  const path = join(dir, "supatype")
  writeFileSync(path, buf)
  const result = spawnSync(process.execPath, [script, path], { encoding: "utf8" })
  return { status: result.status, output: result.stdout + result.stderr }
}

describe("verify-macho-signature", () => {
  it("accepts a complete signature whose page hashes match", () => {
    const { status, output } = verify(buildExecutable())
    expect(output).toContain(`signature ok`)
    expect(output).toContain(`(${CODE_PAGES} pages)`)
    expect(status).toBe(0)
  })

  it("refuses a signature cut off by the space reserved for it", () => {
    const { status, output } = verify(buildExecutable(SIGNATURE_LENGTH - 40))
    expect(output).toContain(`has a signature of ${SIGNATURE_LENGTH} bytes written into ${SIGNATURE_LENGTH - 40}`)
    expect(status).toBe(1)
  })

  it("refuses a binary changed after it was signed", () => {
    const buf = buildExecutable()
    buf.writeUInt8(buf.readUInt8(PAGE_SIZE + 10) ^ 0xff, PAGE_SIZE + 10)
    const { status, output } = verify(buf)
    expect(output).toContain(`does not match page 1 of ${CODE_PAGES}`)
    expect(status).toBe(1)
  })

  it("refuses an executable with no signature", () => {
    const buf = buildExecutable()
    buf.writeUInt32LE(0, 16)
    const { status, output } = verify(buf)
    expect(output).toContain("has no code signature")
    expect(status).toBe(1)
  })

  it("refuses a file that is not a Mach-O executable", () => {
    const { status, output } = verify(Buffer.from("#!/bin/sh\n"))
    expect(output).toContain("is not a 64-bit Mach-O executable")
    expect(status).toBe(1)
  })
})

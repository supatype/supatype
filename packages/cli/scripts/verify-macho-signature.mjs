#!/usr/bin/env node
/**
 * Check that a macOS executable carries a complete code signature whose page hashes match.
 *
 * Usage: verify-macho-signature.mjs <executable>...
 *
 * Apple Silicon kills an executable whose signature is missing or does not cover it, with
 * SIGKILL and no message (exit 137). Bun 1.3.12 cross compiled darwin binaries whose signature
 * was written into half the space it needed, so the hashes for the second half of the file
 * were cut off and every Apple Silicon download of v0.11.0 was killed on launch. GitHub's macOS
 * runners do not enforce signatures, so running the binary in the smoke job passed regardless.
 * This check reads the signature itself, runs on the Linux build runner after rcodesign has
 * re-signed the binary, and needs nothing from Apple.
 *
 * It covers a thin 64-bit Mach-O, which is what Bun emits. Special slots (entitlements and
 * requirements) are not rehashed: an ad-hoc signature has none, and `codesign --verify` on
 * the macOS smoke runner covers the full format.
 */

import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

const MH_MAGIC_64 = 0xfeedfacf
const MACH_HEADER_64_SIZE = 32
const LC_CODE_SIGNATURE = 0x1d
const CSMAGIC_EMBEDDED_SIGNATURE = 0xfade0cc0
const CSMAGIC_CODEDIRECTORY = 0xfade0c02
const HASH_ALGORITHMS = new Map([
  [1, "sha1"],
  [2, "sha256"],
])

class SignatureError extends Error {}

/** Throw unless `end` lies inside `limit`, so a corrupt offset reads as a finding, not a crash. */
function requireWithin(end, limit, what, container = "the file") {
  if (end > limit) {
    throw new SignatureError(`has ${what} that ends ${end - limit} bytes past the end of ${container}`)
  }
}

/** The file range the LC_CODE_SIGNATURE load command reserves for the signature. */
function findSignatureRange(buf) {
  if (buf.length < MACH_HEADER_64_SIZE || buf.readUInt32LE(0) !== MH_MAGIC_64) {
    throw new SignatureError("is not a 64-bit Mach-O executable")
  }
  const commandCount = buf.readUInt32LE(16)
  let offset = MACH_HEADER_64_SIZE
  for (let i = 0; i < commandCount; i++) {
    requireWithin(offset + 8, buf.length, `load command ${i}`)
    const size = buf.readUInt32LE(offset + 4)
    if (buf.readUInt32LE(offset) === LC_CODE_SIGNATURE) {
      requireWithin(offset + 16, buf.length, "a code signature load command")
      const start = buf.readUInt32LE(offset + 8)
      return { start, end: start + buf.readUInt32LE(offset + 12) }
    }
    if (size < 8) throw new SignatureError(`load command ${i} has an impossible size of ${size}`)
    offset += size
  }
  throw new SignatureError("has no code signature, and Apple Silicon kills unsigned executables")
}

/** File offsets of every CodeDirectory in the signature's superblob. */
function findCodeDirectories(buf, range) {
  requireWithin(range.end, buf.length, "a code signature")
  requireWithin(range.start + 12, range.end, "a signature header", "its signature")
  if (buf.readUInt32BE(range.start) !== CSMAGIC_EMBEDDED_SIGNATURE) {
    throw new SignatureError("has a code signature with an unrecognised header")
  }
  const length = buf.readUInt32BE(range.start + 4)
  if (range.start + length > range.end) {
    throw new SignatureError(
      `has a signature of ${length} bytes written into ${range.end - range.start} reserved bytes, so it is cut off`,
    )
  }
  const directories = []
  const count = buf.readUInt32BE(range.start + 8)
  for (let i = 0; i < count; i++) {
    const blob = range.start + buf.readUInt32BE(range.start + 16 + i * 8)
    requireWithin(blob + 4, range.end, `signature blob ${i}`, "its signature")
    if (buf.readUInt32BE(blob) === CSMAGIC_CODEDIRECTORY) directories.push(blob)
  }
  if (directories.length === 0) throw new SignatureError("has a code signature with no code directory")
  return directories
}

/** The fields of a CodeDirectory this check uses, validated against the signature's bounds. */
function readCodeDirectory(buf, at, range) {
  requireWithin(at + 40, range.end, "a code directory header", "its signature")
  const directory = {
    length: buf.readUInt32BE(at + 4),
    hashOffset: buf.readUInt32BE(at + 16),
    pageCount: buf.readUInt32BE(at + 28),
    codeLimit: buf.readUInt32BE(at + 32),
    hashSize: buf[at + 36],
    algorithm: HASH_ALGORITHMS.get(buf[at + 37]),
    pageSize: 2 ** buf[at + 39],
  }
  requireWithin(at + directory.length, range.end, "a code directory", "its signature")
  if (directory.algorithm === undefined) throw new SignatureError(`uses unknown hash type ${buf[at + 37]}`)
  if (directory.codeLimit === 0 || directory.codeLimit > range.start) {
    throw new SignatureError(`signs ${directory.codeLimit} bytes, but the code ends at ${range.start}`)
  }
  const expectedPages = Math.ceil(directory.codeLimit / directory.pageSize)
  if (directory.pageCount !== expectedPages) {
    throw new SignatureError(`hashes ${directory.pageCount} pages, but the code spans ${expectedPages}`)
  }
  return directory
}

/** Rehash every page the CodeDirectory covers and compare it with the stored hash. */
function checkPageHashes(buf, at, directory) {
  const hashes = at + directory.hashOffset
  for (let page = 0; page < directory.pageCount; page++) {
    const start = page * directory.pageSize
    const end = Math.min(start + directory.pageSize, directory.codeLimit)
    const stored = buf.subarray(hashes + page * directory.hashSize, hashes + (page + 1) * directory.hashSize)
    const actual = createHash(directory.algorithm).update(buf.subarray(start, end)).digest().subarray(0, directory.hashSize)
    if (!actual.equals(stored)) {
      throw new SignatureError(`has a signature that does not match page ${page} of ${directory.pageCount}`)
    }
  }
}

/** Throws SignatureError naming the first problem. Returns the number of pages checked. */
function verifyMachOSignature(buf) {
  const range = findSignatureRange(buf)
  let pages = 0
  for (const at of findCodeDirectories(buf, range)) {
    const directory = readCodeDirectory(buf, at, range)
    checkPageHashes(buf, at, directory)
    pages += directory.pageCount
  }
  return pages
}

function main(paths) {
  if (paths.length === 0) {
    console.error("usage: verify-macho-signature.mjs <executable>...")
    return 2
  }
  let failed = false
  for (const path of paths) {
    try {
      const pages = verifyMachOSignature(readFileSync(path))
      console.log(`    signature ok: ${path} (${pages} pages)`)
    } catch (error) {
      if (!(error instanceof SignatureError)) throw error
      console.error(`error: ${path} ${error.message}.`)
      failed = true
    }
  }
  return failed ? 1 : 0
}

process.exitCode = main(process.argv.slice(2))

import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { ensureDbEncryptionKey } from "../src/local-secrets.js"
import { DbEncryptionKeyError, generateDbEncryptionKey } from "../src/db-encryption.js"
import { readEnvFile } from "../src/env-file.js"

/**
 * A lost database encryption key locks out every password and MFA factor, so `ensureDbEncryptionKey`
 * generates only into a project with no key at all, and refuses every other state without writing.
 */

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supatype-dbkey-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const envPath = (): string => join(dir, ".env")
const writeEnv = (text: string): void => writeFileSync(envPath(), text, "utf8")
const readEnv = (): string => readFileSync(envPath(), "utf8")

describe("generateDbEncryptionKey", () => {
  it("makes 32 bytes of base64url and an id of the day and a sha256 prefix of the key", () => {
    const { keyId, key, decryptionKeys } = generateDbEncryptionKey(new Date("2026-12-12T10:00:00Z"))
    expect(Buffer.from(key, "base64url")).toHaveLength(32)
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(keyId).toBe(`k20261212-${createHash("sha256").update(key).digest("hex").slice(0, 8)}`)
    expect(decryptionKeys).toBe(`${keyId}:${key}`)
  })
})

describe("ensureDbEncryptionKey", () => {
  it("generates the three key lines into a .env that has none, and never sets ENABLED", () => {
    writeEnv("JWT_SECRET=kept\n")
    expect(ensureDbEncryptionKey(dir)).toBe(true)
    const env = readEnvFile(dir)
    expect(env["DB_ENCRYPTION_KEY_ID"]).toMatch(/^k\d{8}-[0-9a-f]{8}$/)
    expect(env["DB_DECRYPTION_KEYS"]).toBe(`${env["DB_ENCRYPTION_KEY_ID"]}:${env["DB_ENCRYPTION_KEY"]}`)
    expect(env["JWT_SECRET"]).toBe("kept")
    expect(readEnv()).not.toContain("DB_ENCRYPTION_ENABLED")
  })

  it("leaves a complete key exactly as it is, byte for byte", () => {
    const { keyId, key, decryptionKeys } = generateDbEncryptionKey()
    writeEnv(`DB_ENCRYPTION_KEY_ID=${keyId}\nDB_ENCRYPTION_KEY=${key}\nDB_DECRYPTION_KEYS=${decryptionKeys}\nDB_ENCRYPTION_ENABLED=true\n`)
    const before = readEnv()
    expect(ensureDbEncryptionKey(dir)).toBe(false)
    expect(readEnv()).toBe(before)
  })

  it("keeps older keys in the decryption list and does not touch them", () => {
    const current = generateDbEncryptionKey()
    const old = generateDbEncryptionKey(new Date("2025-01-01T00:00:00Z"))
    const list = `${current.decryptionKeys},${old.decryptionKeys}`
    writeEnv(`DB_ENCRYPTION_KEY_ID=${current.keyId}\nDB_ENCRYPTION_KEY=${current.key}\nDB_DECRYPTION_KEYS=${list}\n`)
    const before = readEnv()
    expect(ensureDbEncryptionKey(dir)).toBe(false)
    expect(readEnv()).toBe(before)
  })

  it("refuses a key id with no key, and writes nothing", () => {
    writeEnv("DB_ENCRYPTION_KEY_ID=k20261212-deadbeef\n")
    const before = readEnv()
    expect(() => ensureDbEncryptionKey(dir)).toThrow(DbEncryptionKeyError)
    expect(() => ensureDbEncryptionKey(dir)).toThrow(/DB_ENCRYPTION_KEY is missing/)
    expect(readEnv()).toBe(before)
  })

  it("refuses a key with no id", () => {
    writeEnv(`DB_ENCRYPTION_KEY=${generateDbEncryptionKey().key}\n`)
    expect(() => ensureDbEncryptionKey(dir)).toThrow(/DB_ENCRYPTION_KEY_ID is missing/)
  })

  it("refuses a decryption list that lacks the current id, and writes nothing", () => {
    const { keyId, key } = generateDbEncryptionKey()
    const other = generateDbEncryptionKey(new Date("2025-01-01T00:00:00Z"))
    writeEnv(`DB_ENCRYPTION_KEY_ID=${keyId}\nDB_ENCRYPTION_KEY=${key}\nDB_DECRYPTION_KEYS=${other.decryptionKeys}\n`)
    const before = readEnv()
    expect(() => ensureDbEncryptionKey(dir)).toThrow(/does not list the current key id/)
    expect(readEnv()).toBe(before)
  })

  it("refuses a different key under the same id in the list", () => {
    const { keyId, key } = generateDbEncryptionKey()
    const other = generateDbEncryptionKey()
    writeEnv(`DB_ENCRYPTION_KEY_ID=${keyId}\nDB_ENCRYPTION_KEY=${key}\nDB_DECRYPTION_KEYS=${keyId}:${other.key}\n`)
    expect(() => ensureDbEncryptionKey(dir)).toThrow(/different key/)
  })

  it("refuses a key that is not 32 bytes", () => {
    writeEnv("DB_ENCRYPTION_KEY_ID=k1\nDB_ENCRYPTION_KEY=short\nDB_DECRYPTION_KEYS=k1:short\n")
    expect(() => ensureDbEncryptionKey(dir)).toThrow(/32 bytes/)
  })

  it("never generates a new key when encryption is on and the key lines are gone", () => {
    writeEnv("DB_ENCRYPTION_ENABLED=true\n")
    expect(() => ensureDbEncryptionKey(dir)).toThrow(/holds no database encryption key/)
    expect(readEnv()).not.toContain("DB_ENCRYPTION_KEY")
  })

  it("does not put the key in its error", () => {
    const { keyId, key } = generateDbEncryptionKey()
    writeEnv(`DB_ENCRYPTION_KEY_ID=${keyId}\nDB_ENCRYPTION_KEY=${key}\n`)
    try {
      ensureDbEncryptionKey(dir)
      expect.unreachable("a missing decryption list is refused")
    } catch (err) {
      expect(String(err)).not.toContain(key)
    }
  })
})

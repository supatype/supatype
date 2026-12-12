import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Command } from "commander"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { dbEncryptionKeyFingerprint, generateDbEncryptionKey } from "../src/db-encryption.js"
import { dbEncryptionKeyStatus, enableDbEncryption, registerKeysEncryption } from "../src/commands/keys-encryption.js"

/**
 * `supatype keys encryption --enable` switches encryption on only after the owner types the
 * fingerprint of the key from their backup, and never prints the key.
 */

let dir: string
let key: ReturnType<typeof generateDbEncryptionKey>
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supatype-keysenc-"))
  key = generateDbEncryptionKey()
  writeFileSync(
    join(dir, ".env"),
    `DB_ENCRYPTION_KEY_ID=${key.keyId}\nDB_ENCRYPTION_KEY=${key.key}\nDB_DECRYPTION_KEYS=${key.decryptionKeys}\nDB_ENCRYPTION_ENABLED=false\n`,
    "utf8",
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const readEnv = (): string => readFileSync(join(dir, ".env"), "utf8")

describe("enableDbEncryption", () => {
  it("refuses a wrong fingerprint and leaves .env as it was", () => {
    const before = readEnv()
    const result = enableDbEncryption(dir, "00000000")
    expect(result.ok).toBe(false)
    expect(readEnv()).toBe(before)
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=false")
  })

  it("refuses a blank fingerprint", () => {
    expect(enableDbEncryption(dir, "  ").ok).toBe(false)
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=false")
  })

  it("refuses the last characters of the key, which a fingerprint must never be", () => {
    expect(enableDbEncryption(dir, key.key.slice(-8)).ok).toBe(false)
  })

  it("accepts the right fingerprint, in any case, and sets ENABLED to true", () => {
    const result = enableDbEncryption(dir, ` ${dbEncryptionKeyFingerprint(key.key).toUpperCase()} `)
    expect(result).toEqual({ ok: true, keyId: key.keyId, alreadyEnabled: false })
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=true")
    expect(readEnv()).toContain(`DB_ENCRYPTION_KEY=${key.key}`)
  })

  it("says so when it is already on", () => {
    enableDbEncryption(dir, dbEncryptionKeyFingerprint(key.key))
    expect(enableDbEncryption(dir, dbEncryptionKeyFingerprint(key.key))).toMatchObject({ ok: true, alreadyEnabled: true })
  })

  it("refuses a project with no key, and a broken one", () => {
    writeFileSync(join(dir, ".env"), "JWT_SECRET=x\n", "utf8")
    expect(() => dbEncryptionKeyStatus(dir)).toThrow(/no database encryption key/)
    expect(() => enableDbEncryption(dir, "00000000")).toThrow()
  })
})

describe("supatype keys encryption", () => {
  async function run(args: string[]): Promise<{ out: string; exitCode: number | undefined }> {
    const lines: string[] = []
    const capture = (...a: unknown[]): void => void lines.push(a.map(String).join(" "))
    vi.spyOn(console, "log").mockImplementation(capture)
    vi.spyOn(console, "error").mockImplementation(capture)
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      lines.push(String(chunk))
      return true
    })
    vi.spyOn(process, "cwd").mockReturnValue(dir)
    let exitCode: number | undefined
    vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      exitCode = code ?? 0
      throw new Error("exit")
    }) as never)
    const program = new Command().exitOverride()
    registerKeysEncryption(program.command("keys"))
    await program.parseAsync(["node", "supatype", "keys", "encryption", ...args]).catch(() => undefined)
    return { out: lines.join("\n"), exitCode }
  }

  it("--enable with a wrong --fingerprint exits non-zero and changes nothing", async () => {
    const { exitCode, out } = await run(["--enable", "--fingerprint", "ffffffff"])
    expect(exitCode).toBe(1)
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=false")
    expect(out).not.toContain(key.key)
  })

  it("--enable with the right --fingerprint switches it on and prints the key id, never the key", async () => {
    const { exitCode, out } = await run(["--enable", "--fingerprint", dbEncryptionKeyFingerprint(key.key)])
    expect(exitCode).toBeUndefined()
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=true")
    expect(out).toContain(key.keyId)
    expect(out).not.toContain(key.key)
  })

  it("--enable without --fingerprint and no terminal refuses", async () => {
    const { exitCode } = await run(["--enable"])
    expect(exitCode).toBe(1)
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=false")
  })

  it("without --enable only shows the state", async () => {
    const { out } = await run([])
    expect(out).toContain(key.keyId)
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=false")
  })
})

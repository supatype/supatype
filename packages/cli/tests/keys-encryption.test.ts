import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Command } from "commander"
import { Readable } from "node:stream"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { generateDbEncryptionKey } from "../src/db-encryption.js"
import { dbEncryptionKeyStatus, enableDbEncryption, registerKeysEncryption } from "../src/commands/keys-encryption.js"

/**
 * `supatype keys encryption --enable` switches encryption on only after the owner re-enters the whole
 * key from their backup (hidden prompt, or stdin with --key-stdin, never an argument), and never
 * prints the key.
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
let restoreStdin: (() => void) | undefined
/** Replace process.stdin with `text` as a stream until the test ends, restoring the real descriptor. */
function feedStdin(text: string): void {
  const original = Object.getOwnPropertyDescriptor(process, "stdin")
  Object.defineProperty(process, "stdin", { value: Readable.from([text]), configurable: true })
  restoreStdin = () => {
    if (original !== undefined) Object.defineProperty(process, "stdin", original)
  }
}
afterEach(() => {
  restoreStdin?.()
  restoreStdin = undefined
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const readEnv = (): string => readFileSync(join(dir, ".env"), "utf8")

describe("enableDbEncryption", () => {
  it("refuses a wrong key and leaves .env as it was", () => {
    const before = readEnv()
    const result = enableDbEncryption(dir, generateDbEncryptionKey().key)
    expect(result.ok).toBe(false)
    expect(readEnv()).toBe(before)
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=false")
  })

  it("refuses a blank key", () => {
    expect(enableDbEncryption(dir, "  ").ok).toBe(false)
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=false")
  })

  it("refuses part of the key, such as its first or last characters", () => {
    expect(enableDbEncryption(dir, key.key.slice(0, 8)).ok).toBe(false)
    expect(enableDbEncryption(dir, key.key.slice(-8)).ok).toBe(false)
    expect(enableDbEncryption(dir, key.key.slice(0, -1)).ok).toBe(false)
  })

  it("accepts the whole key, with surrounding space, and sets ENABLED to true", () => {
    const result = enableDbEncryption(dir, `  ${key.key}\n`)
    expect(result).toEqual({ ok: true, keyId: key.keyId, alreadyEnabled: false })
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=true")
    expect(readEnv()).toContain(`DB_ENCRYPTION_KEY=${key.key}`)
  })

  it("never puts either key in a refusal", () => {
    const wrong = generateDbEncryptionKey().key
    const result = enableDbEncryption(dir, wrong)
    expect(JSON.stringify(result)).not.toContain(wrong)
    expect(JSON.stringify(result)).not.toContain(key.key)
  })

  it("says so when it is already on", () => {
    enableDbEncryption(dir, key.key)
    expect(enableDbEncryption(dir, key.key)).toMatchObject({ ok: true, alreadyEnabled: true })
  })

  it("refuses a project with no key, and a broken one", () => {
    writeFileSync(join(dir, ".env"), "JWT_SECRET=x\n", "utf8")
    expect(() => dbEncryptionKeyStatus(dir)).toThrow(/no database encryption key/)
    expect(() => enableDbEncryption(dir, key.key)).toThrow()
  })
})

describe("supatype keys encryption", () => {
  async function run(args: string[], stdin?: string): Promise<{ out: string; exitCode: number | undefined }> {
    const lines: string[] = []
    const capture = (...a: unknown[]): void => void lines.push(a.map(String).join(" "))
    vi.spyOn(console, "log").mockImplementation(capture)
    vi.spyOn(console, "error").mockImplementation(capture)
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      lines.push(String(chunk))
      return true
    })
    vi.spyOn(process, "cwd").mockReturnValue(dir)
    if (stdin !== undefined) feedStdin(stdin)
    let exitCode: number | undefined
    vi.spyOn(process, "exit").mockImplementation((code) => {
      exitCode = code === undefined || code === null ? 0 : Number(code)
      throw new Error("exit")
    })
    const program = new Command().exitOverride()
    registerKeysEncryption(program.command("keys"))
    await program.parseAsync(["node", "supatype", "keys", "encryption", ...args]).catch((err: unknown) => {
      // Commander refuses an unknown option itself, before the command runs.
      if (err instanceof Error && "code" in err && String(err.code).startsWith("commander.")) exitCode = 1
    })
    return { out: lines.join("\n"), exitCode }
  }

  it("--enable --key-stdin with a wrong key exits non-zero and changes nothing", async () => {
    const wrong = generateDbEncryptionKey().key
    const { exitCode, out } = await run(["--enable", "--key-stdin"], `${wrong}\n`)
    expect(exitCode).toBe(1)
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=false")
    expect(out).not.toContain(key.key)
    expect(out).not.toContain(wrong)
  })

  it("--enable --key-stdin with the right key switches it on and prints the key id, never the key", async () => {
    const { exitCode, out } = await run(["--enable", "--key-stdin"], `${key.key}\n`)
    expect(exitCode).toBeUndefined()
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=true")
    expect(out).toContain(key.keyId)
    expect(out).not.toContain(key.key)
  })

  it("--enable without --key-stdin and no terminal refuses", async () => {
    const { exitCode } = await run(["--enable"])
    expect(exitCode).toBe(1)
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=false")
  })

  it("has no --fingerprint or --key option, so the key cannot be given as an argument", async () => {
    const { exitCode } = await run(["--enable", "--key", key.key])
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=false")
    expect(exitCode).not.toBeUndefined()
    const second = await run(["--enable", "--fingerprint", "ffffffff"])
    expect(second.exitCode).not.toBeUndefined()
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=false")
  })

  it("without --enable only shows the state", async () => {
    const { out } = await run([])
    expect(out).toContain(key.keyId)
    expect(readEnv()).toContain("DB_ENCRYPTION_ENABLED=false")
  })
})

import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { mkdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { defaultScaffoldOptions, initSecretLines, scaffold } from "../src/commands/init.js"
import { readEnvFile } from "../src/env-file.js"
import { assertUsableDbEncryptionKey, readDbEncryptionEnv } from "../src/db-encryption.js"

/**
 * init writes the database encryption key into `.env`. Local development has it on at once, with a
 * warning that a lost key locks out every password and MFA factor; production self-host stays off
 * until `supatype keys encryption --enable`.
 */

let dir: string
beforeEach(() => {
  dir = join(tmpdir(), `dt-init-dbenc-${process.pid}-${Date.now()}`)
  mkdirSync(dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("init .env database encryption", () => {
  it("generates a usable key and turns it on for local development", () => {
    scaffold(dir, defaultScaffoldOptions("dev-app"))
    const env = readEnvFile(dir)
    expect(env["DB_ENCRYPTION_ENABLED"]).toBe("true")
    expect(() => assertUsableDbEncryptionKey(readDbEncryptionEnv(env))).not.toThrow()
    expect(readFileSync(join(dir, ".env"), "utf8")).toMatch(/BACK IT UP: losing it locks out every password and MFA factor/)
  })

  it("generates a usable key but leaves it off for production self-host", () => {
    scaffold(dir, defaultScaffoldOptions("prod-app", "self-host"))
    const env = readEnvFile(dir)
    expect(env["DB_ENCRYPTION_ENABLED"]).toBe("false")
    expect(() => assertUsableDbEncryptionKey(readDbEncryptionEnv(env))).not.toThrow()
  })
})

describe("init's secrets list: database encryption key", () => {
  it("warns that a lost key locks out every password and MFA factor, for local development", () => {
    const line = initSecretLines("local", "later").find((l) => l.startsWith("DB_ENCRYPTION_KEY"))
    expect(line).toMatch(/BACK IT UP/)
    expect(line).toMatch(/locks out every password and MFA factor/)
    expect(line).toMatch(/on for local development/)
  })

  it("points production self-host at the confirm command", () => {
    const line = initSecretLines("local", "self-host").find((l) => l.startsWith("DB_ENCRYPTION_KEY"))
    expect(line).toMatch(/supatype keys encryption --enable/)
    expect(line).toMatch(/locks out every password and MFA factor/)
  })
})

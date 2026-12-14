import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { renderSelfHostCompose } from "../src/self-host-compose.js"
import { validateProjectConfig, type SupatypeProjectConfig } from "../src/project-config.js"
import { nativeDbEncryptionEnv } from "../src/db-encryption.js"
import { nativeDbEncryptionSettings } from "../src/local-secrets.js"
import { generateDbEncryptionKey } from "../src/db-encryption.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"

/**
 * The database encryption key reaches the server through four `.env` names. An empty ENCRYPT value
 * stops the server starting, so it must render `false` when nothing is set, and the key lines are
 * required only once encryption is on.
 */

const ENCRYPT = "SUPATYPE_SECURITY_DB_ENCRYPTION_ENCRYPT"
const KEY_ID = "SUPATYPE_SECURITY_DB_ENCRYPTION_ENCRYPTION_KEY_ID"
const KEY = "SUPATYPE_SECURITY_DB_ENCRYPTION_ENCRYPTION_KEY"
const KEYS = "SUPATYPE_SECURITY_DB_ENCRYPTION_DECRYPTION_KEYS"

function config(): SupatypeProjectConfig {
  return validateProjectConfig(
    {
      project: { name: "acme" },
      server: { mode: "dev" as const },
      app: { mode: "none" as const },
      database: { provider: "docker" as const },
      versions: { postgres: "17.2", deno: DENO_RELEASE_PIN },
    },
    "supatype.config.ts",
  )
}

/** The server service's environment, as `KEY: value` pairs. */
function serverEnv(compose: string): Map<string, string> {
  const block = /^ {2}server:\n([\s\S]*?)(?=^ {2}[a-z][a-z-]*:\n)/m.exec(compose)?.[1] ?? ""
  const out = new Map<string, string>()
  for (const line of block.split("\n")) {
    const match = /^\s{6}([A-Z_]+):\s*(.*)$/.exec(line)
    if (match?.[1] !== undefined) out.set(match[1], (match[2] ?? "").replace(/^"|"$/g, ""))
  }
  return out
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supatype-dbenc-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function writeEnv(lines: Record<string, string>): void {
  writeFileSync(join(dir, ".env"), Object.entries(lines).map(([k, v]) => `${k}=${v}`).join("\n") + "\n", "utf8")
}

describe("compose: database encryption", () => {
  it("renders ENCRYPT as false when nothing is set, and never empty", () => {
    writeEnv({ JWT_SECRET: "x" })
    const vars = serverEnv(renderSelfHostCompose(config(), dir))
    expect(vars.get(ENCRYPT)).toBe("false")
  })

  it("renders the same ENCRYPT value as native dev for a differently cased true", () => {
    const { keyId, key, decryptionKeys } = generateDbEncryptionKey()
    writeEnv({ DB_ENCRYPTION_KEY_ID: keyId, DB_ENCRYPTION_KEY: key, DB_DECRYPTION_KEYS: decryptionKeys, DB_ENCRYPTION_ENABLED: "TRUE" })
    const rendered = serverEnv(renderSelfHostCompose(config(), dir)).get(ENCRYPT)
    expect(nativeDbEncryptionEnv(dir)[ENCRYPT]).toBe("true")
    expect(rendered).toBe("true")
  })

  it("starts with encryption off and no key: the key lines are optional", () => {
    writeEnv({ JWT_SECRET: "x" })
    const vars = serverEnv(renderSelfHostCompose(config(), dir))
    expect(vars.get(KEY_ID)).toBe("${DB_ENCRYPTION_KEY_ID:-}")
    expect(vars.get(KEY)).toBe("${DB_ENCRYPTION_KEY:-}")
    expect(vars.get(KEYS)).toBe("${DB_DECRYPTION_KEYS:-}")
  })

  it("renders no ENCRYPT value that can be empty, whatever .env holds", () => {
    for (const enabled of ["", "false", "true", "TRUE", "yes"]) {
      writeEnv({ DB_ENCRYPTION_ENABLED: enabled })
      const value = serverEnv(renderSelfHostCompose(config(), dir)).get(ENCRYPT) ?? ""
      expect(value).toMatch(/^(true|false)$/)
    }
  })

  it("requires the three key lines once encryption is on", () => {
    writeEnv({ DB_ENCRYPTION_ENABLED: "true" })
    const vars = serverEnv(renderSelfHostCompose(config(), dir))
    expect(vars.get(ENCRYPT)).toBe("true")
    expect(vars.get(KEY_ID)).toBe("${DB_ENCRYPTION_KEY_ID:?DB_ENCRYPTION_KEY_ID is missing from .env}")
    expect(vars.get(KEY)).toBe("${DB_ENCRYPTION_KEY:?DB_ENCRYPTION_KEY is missing from .env}")
    expect(vars.get(KEYS)).toBe("${DB_DECRYPTION_KEYS:?DB_DECRYPTION_KEYS is missing from .env}")
  })
})

describe("native dev: database encryption", () => {
  it("passes ENCRYPT false and no key settings when .env has none", () => {
    writeEnv({ JWT_SECRET: "x" })
    expect(nativeDbEncryptionEnv(dir)).toEqual({ [ENCRYPT]: "false" })
  })

  it("passes ENCRYPT false for an empty DB_ENCRYPTION_ENABLED, never an empty value", () => {
    writeEnv({ DB_ENCRYPTION_ENABLED: "" })
    expect(nativeDbEncryptionEnv(dir)[ENCRYPT]).toBe("false")
  })

  it("passes all four settings when enabled", () => {
    const { keyId, key, decryptionKeys } = generateDbEncryptionKey()
    writeEnv({
      DB_ENCRYPTION_KEY_ID: keyId,
      DB_ENCRYPTION_KEY: key,
      DB_DECRYPTION_KEYS: decryptionKeys,
      DB_ENCRYPTION_ENABLED: "true",
    })
    expect(nativeDbEncryptionSettings(dir)).toEqual({
      [ENCRYPT]: "true",
      [KEY_ID]: keyId,
      [KEY]: key,
      [KEYS]: decryptionKeys,
    })
  })

  it("generates the key for a project without one, and leaves encryption off", () => {
    writeEnv({ JWT_SECRET: "x" })
    const settings = nativeDbEncryptionSettings(dir)
    expect(settings[ENCRYPT]).toBe("false")
    expect(settings[KEY_ID]).toMatch(/^k\d{8}-[0-9a-f]{8}$/)
  })
})

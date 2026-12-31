import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { buildEnv, filterBaseEnv, publicBuildVars, readDeclaredSecrets, redactSecrets } from "../src/env.js"
import { parseManifest } from "../src/manifest.js"

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempSecrets(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "supatype-secrets-"))
  roots.push(dir)
  for (const [name, value] of Object.entries(files)) writeFileSync(join(dir, name), value)
  return dir
}

function serviceRoleJwt(): string {
  const payload = Buffer.from(JSON.stringify({ role: "service_role" }), "utf8").toString("base64url")
  return `eyJhbGciOiJIUzI1NiJ9.${payload}.signature`
}

const MANIFEST = parseManifest({
  build: { framework: "vite", buildCommand: "vite build", outputDirectory: "dist", directory: ".", packageManager: "npm", spa: true },
  apiUrl: "https://api.example.com",
  anonKey: "anon-public",
  publicEnv: { MAPS_KEY: "maps-public" },
  secrets: ["CMS_TOKEN"],
})

describe("filterBaseEnv", () => {
  it("drops Supatype platform values and every service role spelling", () => {
    const filtered = filterBaseEnv({
      PATH: "/usr/bin",
      HOME: "/tmp",
      SUPATYPE_DATABASE_URL: "postgres://secret",
      SUPATYPE_URL: "https://container-value",
      SUPATYPE_SERVICE_ROLE_KEY: "role",
      SERVICE_ROLE_KEY: "role",
      SUPABASE_SERVICE_ROLE_KEY: "role",
      ANON_KEY: "anon",
      EMPTY: undefined,
    })
    expect(filtered).toEqual({ PATH: "/usr/bin", HOME: "/tmp", ANON_KEY: "anon" })
  })
})

describe("readDeclaredSecrets", () => {
  it("reads only declared names and refuses a missing or reserved one", () => {
    const dir = tempSecrets({ CMS_TOKEN: "token-value", UNDECLARED: "other" })
    expect(readDeclaredSecrets(dir, ["CMS_TOKEN"])).toEqual({ CMS_TOKEN: "token-value" })
    expect(() => readDeclaredSecrets(dir, ["MISSING"])).toThrow("MISSING")
    expect(() => readDeclaredSecrets(dir, ["SERVICE_ROLE_KEY"])).toThrow("service role")
    expect(() => readDeclaredSecrets(dir, ["SUPATYPE_URL"])).toThrow("SUPATYPE_")
  })
})

describe("publicBuildVars", () => {
  it("writes the API URL, anon key and public values under every framework prefix", () => {
    const vars = publicBuildVars(MANIFEST)
    expect(vars["SUPATYPE_URL"]).toBe("https://api.example.com")
    expect(vars["VITE_SUPATYPE_URL"]).toBe("https://api.example.com")
    expect(vars["NEXT_PUBLIC_SUPATYPE_URL"]).toBe("https://api.example.com")
    expect(vars["SUPATYPE_ANON_KEY"]).toBe("anon-public")
    expect(vars["PUBLIC_SUPATYPE_ANON_KEY"]).toBe("anon-public")
    expect(vars["VITE_MAPS_KEY"]).toBe("maps-public")
    expect(vars["NEXT_PUBLIC_MAPS_KEY"]).toBe("maps-public")
  })

  it("refuses a service role anon key and secret-looking public values", () => {
    const withRole = parseManifest({ anonKey: serviceRoleJwt() })
    expect(() => publicBuildVars(withRole)).toThrow("service role")
    const withSecret = parseManifest({ publicEnv: { STRIPE_KEY: "sk_live_1234567890" } })
    expect(() => publicBuildVars(withSecret)).toThrow("secret key")
    const equalToSecret = parseManifest({ publicEnv: { LEAK: "token-value" } })
    expect(() => publicBuildVars(equalToSecret, ["token-value"])).toThrow("secret this project holds")
    const badName = parseManifest({ publicEnv: { VITE_X: "x" } })
    expect(() => publicBuildVars(badName)).toThrow("VITE_")
  })
})

describe("buildEnv", () => {
  it("excludes platform secrets and includes only declared secrets and public values", () => {
    const baseEnv = {
      PATH: "/usr/bin",
      SUPATYPE_SERVICE_ROLE_KEY: "platform-role",
      SUPATYPE_DATABASE_URL: "postgres://platform",
      SERVICE_ROLE_KEY: "service-role",
    }
    const env = buildEnv({ baseEnv, manifest: MANIFEST, secrets: { CMS_TOKEN: "token-value", UNDECLARED: "leak" } })
    expect(env).toEqual({
      PATH: "/usr/bin",
      CMS_TOKEN: "token-value",
      SUPATYPE_URL: "https://api.example.com",
      VITE_SUPATYPE_URL: "https://api.example.com",
      PUBLIC_SUPATYPE_URL: "https://api.example.com",
      NEXT_PUBLIC_SUPATYPE_URL: "https://api.example.com",
      EXPO_PUBLIC_SUPATYPE_URL: "https://api.example.com",
      SUPATYPE_ANON_KEY: "anon-public",
      VITE_SUPATYPE_ANON_KEY: "anon-public",
      PUBLIC_SUPATYPE_ANON_KEY: "anon-public",
      NEXT_PUBLIC_SUPATYPE_ANON_KEY: "anon-public",
      EXPO_PUBLIC_SUPATYPE_ANON_KEY: "anon-public",
      VITE_MAPS_KEY: "maps-public",
      PUBLIC_MAPS_KEY: "maps-public",
      NEXT_PUBLIC_MAPS_KEY: "maps-public",
      EXPO_PUBLIC_MAPS_KEY: "maps-public",
    })
    expect(baseEnv.SUPATYPE_SERVICE_ROLE_KEY).toBe("platform-role")
  })

  it("refuses an undeclared secret as a public value and a secret colliding with a public key", () => {
    const leaking = parseManifest({ publicEnv: { TOKEN: "token-value" }, secrets: ["CMS_TOKEN"] })
    expect(() => buildEnv({ baseEnv: {}, manifest: leaking, secrets: { CMS_TOKEN: "token-value" } })).toThrow("secret this project holds")
    const colliding = parseManifest({ secrets: ["VITE_MAPS_KEY"], publicEnv: { MAPS_KEY: "maps-public" } })
    expect(() => buildEnv({ baseEnv: {}, manifest: colliding, secrets: { VITE_MAPS_KEY: "secret" } })).toThrow("cannot also be a public build value")
    expect(() => buildEnv({ baseEnv: {}, manifest: MANIFEST, secrets: {} })).toThrow("CMS_TOKEN")
  })
})

describe("redactSecrets", () => {
  it("replaces every secret value, longest first, and ignores empty values", () => {
    expect(redactSecrets("token-value and token", ["token", "token-value", ""])).toBe("*** and ***")
    expect(redactSecrets("nothing here", ["secret"])).toBe("nothing here")
  })

  it("replaces a secret that ends with a newline in line-by-line output", () => {
    expect(redactSecrets("token=MADEUPVALUE2", ["MADEUPVALUE2\n"])).toBe("token=***")
    expect(redactSecrets("token=MADEUPVALUE3", ["MADEUPVALUE3\r\n"])).toBe("token=***")
  })

  it("replaces each non-trivial line of a multi-line secret", () => {
    const secret = "-----A-----\nMADEUPLINE\n-----B-----\n"
    for (const line of ["-----A-----", "MADEUPLINE", "-----B-----"]) {
      expect(redactSecrets(`line ${line} here`, [secret])).toBe("line *** here")
    }
  })
})

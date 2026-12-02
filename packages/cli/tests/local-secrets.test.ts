import { describe, expect, it } from "vitest"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import {
  FALLBACK_AUTHENTICATOR_PASSWORD,
  FALLBACK_POSTGRES_PASSWORD,
  FALLBACK_SQL_EDITOR_PASSWORD,
  devAuthenticatorPassword,
  devDatabaseIdentity,
  devDatabaseUrl,
  devJwtSecret,
  devPostgresPassword,
  devMcpDataPassword,
  ensureMcpDataPassword,
  devSqlEditorPassword,
  FALLBACK_MCP_DATA_PASSWORD,
  secretFingerprint,
  seedMissingLocalSecrets,
} from "../src/local-secrets.js"
import { upsertEnvFile } from "../src/env-file.js"
import { validateProjectConfig, type SupatypeProjectConfig } from "../src/project-config.js"

/** A project on the bundled database, the only kind `seedMissingLocalSecrets` seeds a password for. */
const bundledConfig = (): SupatypeProjectConfig =>
  validateProjectConfig(
    {
      project: { name: "acme" },
      server: { mode: "dev" },
      app: { mode: "none" },
      database: { provider: "docker" },
    },
    "supatype.config.ts",
  )

// The bug these exist to prevent: `supatype dev` used to pin POSTGRES_PASSWORD and JWT_SECRET
// to published constants in `.env` on every run, the same `.env` a self-host deployment reads.
// A generated secret survived until the developer's next `dev`, then reverted silently, and the
// deployment went out with a secret anyone can look up.

function project(env?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "supatype-secrets-"))
  if (env !== undefined) writeFileSync(join(dir, ".env"), env, "utf8")
  return dir
}

describe("resolving local secrets", () => {
  it("prefers the project's own values", () => {
    const dir = project("JWT_SECRET=mine\nPOSTGRES_PASSWORD=pg-mine\nAUTHENTICATOR_PASSWORD=auth-mine\n")
    expect(devJwtSecret(dir)).toBe("mine")
    expect(devPostgresPassword(dir)).toBe("pg-mine")
    expect(devAuthenticatorPassword(dir)).toBe("auth-mine")
  })

  // A project with no `.env` still has to start, so the password constants remain, as fallbacks only.
  it("falls back when the project has none", () => {
    const dir = project()
    expect(devPostgresPassword(dir)).toBe(FALLBACK_POSTGRES_PASSWORD)
    expect(devAuthenticatorPassword(dir)).toBe(FALLBACK_AUTHENTICATOR_PASSWORD)
  })

  it("resolves the SQL editor password from .env, falling back when absent", () => {
    expect(devSqlEditorPassword(project("SUPATYPE_SQL_EDITOR_PASSWORD=editor-mine\n"))).toBe(
      "editor-mine",
    )
    expect(devSqlEditorPassword(project())).toBe(FALLBACK_SQL_EDITOR_PASSWORD)
  })
})

describe("the app MCP data login's password", () => {
  it("resolves from .env, falling back when absent", () => {
    expect(devMcpDataPassword(project("SUPATYPE_MCP_DATA_PASSWORD=mcp-mine\n"))).toBe("mcp-mine")
    expect(devMcpDataPassword(project())).toBe(FALLBACK_MCP_DATA_PASSWORD)
  })

  // Generated, never a published constant: ensureMcpDataPassword writes it once (every compose command
  // and dev run it), so seedMissingLocalSecrets has nothing to add.
  it("is generated once into .env when missing, and never replaced", () => {
    const dir = project("JWT_SECRET=abc\n")
    ensureMcpDataPassword(dir)
    const read = (): string => readFileSync(join(dir, ".env"), "utf8")
    const first = /^SUPATYPE_MCP_DATA_PASSWORD=(.+)$/m.exec(read())?.[1]
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/)
    ensureMcpDataPassword(dir)
    expect(read().match(/SUPATYPE_MCP_DATA_PASSWORD=/g)).toHaveLength(1)
    expect(read()).toContain(`SUPATYPE_MCP_DATA_PASSWORD=${first}`)
    expect(seedMissingLocalSecrets(dir, bundledConfig())).not.toHaveProperty("SUPATYPE_MCP_DATA_PASSWORD")
  })
})

describe("seedMissingLocalSecrets and the SQL editor password", () => {
  it("fills the editor password with the fallback when .env has none", () => {
    expect(seedMissingLocalSecrets(project(), bundledConfig())["SUPATYPE_SQL_EDITOR_PASSWORD"]).toBe(
      FALLBACK_SQL_EDITOR_PASSWORD,
    )
  })

  // The role's password lives in the volume; replacing the project's value would lock it out.
  it("does not hand back an editor password the project already has", () => {
    const seeded = seedMissingLocalSecrets(
      project("SUPATYPE_SQL_EDITOR_PASSWORD=generated-editor\n"),
      bundledConfig(),
    )
    expect(seeded).not.toHaveProperty("SUPATYPE_SQL_EDITOR_PASSWORD")
  })
})

describe("the dev env write does not clobber secrets", () => {
  // This is the regression. `upsertEnvFile` replaces any key handed to it, so the guarantee has
  // to be that the dev path never hands it these, asserted here at the level that matters:
  // write what dev writes, then check the secrets are byte-identical.
  it("leaves generated secrets untouched across repeated writes", () => {
    const dir = project(
      "JWT_SECRET=generated-secret-value\nPOSTGRES_PASSWORD=generated-pg-value\nAUTHENTICATOR_PASSWORD=generated-auth-value\n",
    )
    const before = readFileSync(join(dir, ".env"), "utf8")

    // The keys `upsertDevComposeEnv` legitimately owns: derived values and local ports.
    for (let run = 0; run < 2; run++) {
      upsertEnvFile(dir, {
        POSTGRES_USER: "supatype_admin",
        POSTGRES_DB: "supatype",
        AUTHENTICATOR_PASSWORD: devAuthenticatorPassword(dir),
        ANON_KEY: `anon-${run}`,
        SERVICE_ROLE_KEY: `service-${run}`,
        SUPATYPE_KONG_PORT: "18473",
      })
    }

    const after = readFileSync(join(dir, ".env"), "utf8")
    const value = (content: string, key: string): string | undefined =>
      content.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1]

    for (const key of ["JWT_SECRET", "POSTGRES_PASSWORD", "AUTHENTICATOR_PASSWORD"]) {
      expect(value(after, key), `${key} must survive a dev run`).toBe(value(before, key))
    }
    // Derived keys are still expected to move.
    expect(value(after, "ANON_KEY")).toBe("anon-1")
  })
})

describe("secretFingerprint", () => {
  // The ready panel used to echo the JWT secret in full. Harmless for a published constant,
  // wrong once it is the project's own.
  it("does not reveal the secret", () => {
    const secret = "super-secret-value-that-must-not-be-printed"
    const tag = secretFingerprint(secret)
    expect(secret).not.toContain(tag)
    expect(tag).toMatch(/^[0-9a-f]{8}$/)
  })

  it("is stable and distinguishes secrets", () => {
    expect(secretFingerprint("a")).toBe(secretFingerprint("a"))
    expect(secretFingerprint("a")).not.toBe(secretFingerprint("b"))
  })
})

describe("devDatabaseIdentity", () => {
  it("is the project's password and database, as the bundled superuser", () => {
    const dir = project("POSTGRES_PASSWORD=pg-mine\nPOSTGRES_DB=shop\n")
    expect(devDatabaseIdentity(dir)).toEqual({
      user: "supatype_admin",
      password: "pg-mine",
      database: "shop",
    })
    expect(devDatabaseUrl(dir, "db:5432")).toBe(
      "postgresql://supatype_admin:pg-mine@db:5432/shop?sslmode=disable",
    )
  })

  // The bundled image runs as supatype_admin whatever `.env` says, so a different POSTGRES_USER
  // is not a login the CLI can use. Reading it would point every psql at a role that is not there.
  it("does not take the user from .env", () => {
    expect(devDatabaseIdentity(project("POSTGRES_USER=postgres\n")).user).toBe("supatype_admin")
  })

  it("falls back to the compose file's database name", () => {
    expect(devDatabaseIdentity(project()).database).toBe("supatype")
  })
})

describe("a project with no JWT_SECRET", () => {
  // The published fallback signed tokens for any project without one, and the docker dev path
  // wrote it into the same `.env` a self-host deployment reads, so it could reach a server.
  const published = "super-secret-jwt-token-with-at-least-32-characters-long"

  it("gets a generated secret written to .env, not the published one", () => {
    const dir = project("POSTGRES_PASSWORD=pg\n")
    const secret = devJwtSecret(dir)
    expect(secret).not.toBe(published)
    expect(secret.length).toBeGreaterThanOrEqual(32)
    expect(readFileSync(join(dir, ".env"), "utf8")).toContain(`JWT_SECRET=${secret}\n`)
    expect(devJwtSecret(dir)).toBe(secret)
  })

  it("keeps the secret a project already has, even the published one", () => {
    // Replacing it would invalidate every token already issued against it.
    const dir = project(`JWT_SECRET=${published}\n`)
    expect(devJwtSecret(dir)).toBe(published)
  })

  it("is never seeded with the published secret by the dev env write", () => {
    expect(seedMissingLocalSecrets(project(), bundledConfig())).not.toHaveProperty("JWT_SECRET")
  })
})

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ExtractedSchemaAstV2 } from "@supatype/schema-extract/schema-ast-v2"
import { assertPushPreflight } from "../src/commands/push.js"
import { emailSecretNamesFromMap } from "@supatype/schema-extract/model-emails"
import { nativeIntegrationServerEnv, projectIntegrationSecretNames } from "../src/integrations/deploy-maps.js"
import { pushIntegrationSecrets } from "../src/integrations/secrets-push.js"
import { schemaPathFromProject } from "../src/project-config.js"
import { projectConfig } from "./support/project-config.js"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const SCHEMA = `import type { Model, UUID } from "@supatype/types"
export type Booking = Model<{ id: UUID }, { emails: { made: { on: ["create"]; to: "env(OWNER_EMAIL)" } } }>
`

function project(): string {
  const cwd = mkdtempSync(join(tmpdir(), "supatype-emails-push-"))
  dirs.push(cwd)
  const schema = schemaPathFromProject(projectConfig(), cwd)
  mkdirSync(dirname(schema), { recursive: true })
  writeFileSync(schema, SCHEMA)
  return cwd
}

function printed(): string[] {
  const said: string[] = []
  for (const stream of ["log", "warn", "error"] as const) {
    vi.spyOn(console, stream).mockImplementation((...args: unknown[]) => void said.push(args.join(" ")))
  }
  return said
}

describe("the recipient variable of an email", () => {
  it("is read from the maps, once, and not for a column recipient", () => {
    const entry = { model: "Booking", events: ["create" as const], details: {} }
    expect(
      emailSecretNamesFromMap({
        booking: { a: { ...entry, to: { env: "OWNER_EMAIL" } }, b: { ...entry, to: { env: "OWNER_EMAIL" } }, c: { ...entry, to: { column: "email" } } },
      }),
    ).toEqual(["OWNER_EMAIL"])
    expect(emailSecretNamesFromMap(undefined)).toEqual([])
  })

  it("is passed to the server, for compose and for native dev, and named when unset", () => {
    const cwd = project()
    expect(projectIntegrationSecretNames(cwd, projectConfig(), () => undefined)).toEqual(["OWNER_EMAIL"])
    const said: string[] = []
    const say = (message: string): void => void said.push(message)
    expect(nativeIntegrationServerEnv(cwd, projectConfig(), { OWNER_EMAIL: "o@example.com" }, say)).toEqual({
      SUPATYPE_INTEGRATION_OWNER_EMAIL: "o@example.com",
    })
    nativeIntegrationServerEnv(cwd, projectConfig(), {}, say)
    expect(said).toEqual(["OWNER_EMAIL is not set; an email will not be sent"])
  })

  it("is warned about by a push to this machine's own stack", async () => {
    const said = printed()
    const target = { mode: "local", environment: "local", projectRef: "demo", apiBaseUrl: "https://api.example.test", apiPrefix: "/api/v1", token: "key", link: null } as const
    await pushIntegrationSecrets({}, target, {}, [], { webhooks: [], emails: ["OWNER_EMAIL"] })
    expect(said.join("\n")).toContain("OWNER_EMAIL is not set; an email will not be sent")
  })
})

describe("a push of a schema that declares emails", () => {
  const preflight = (ast: ExtractedSchemaAstV2): string => {
    const said = printed()
    const fail = ((message: string) => {
      throw new Error(message)
    }) as Parameters<typeof assertPushPreflight>[3]
    assertPushPreflight(project(), projectConfig(), ast, fail)
    return said.join("\n")
  }

  it("says once that they are only sent where sending is on", () => {
    const said = preflight({ astVersion: 2, models: [], emails: ["made", "paid"] })
    expect(said.match(/only where sending is turned on/g)).toHaveLength(1)
    expect(said).toContain("made, paid")
  })

  it("says nothing for a schema with none", () => {
    expect(preflight({ astVersion: 2, models: [] })).not.toContain("sending is turned on")
  })
})

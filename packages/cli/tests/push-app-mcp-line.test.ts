import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ProjectLink } from "../src/link.js"
import type { DeployTarget } from "../src/resolve-target.js"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"
import { projectConfig } from "./support/project-config.js"
import { writeFileSync } from "node:fs"

/**
 * A push says whether the app MCP is on, where, and how many models and tools it serves, or that
 * it is off, once the schema is applied.
 */
vi.mock("../src/type-generation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/type-generation.js")>()),
  writeGeneratedTypes: async () => ["Types written"],
}))

const { finishTargetPush } = await import("../src/commands/push.js")

const said: string[] = []
let cwd = ""

beforeEach(() => {
  said.length = 0
  cwd = mkdtempSync(join(tmpdir(), "supatype-push-app-mcp-"))
  for (const stream of ["log", "warn", "error"] as const) {
    vi.spyOn(console, stream).mockImplementation((...args: unknown[]) => void said.push(args.join(" ")))
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

const SCHEMA = `import type { LoggedIn, Model, UUID } from "@supatype/types"
export type Note = Model<{ id: UUID; body: string }, { access: { read: LoggedIn }; mcp: { description: "A note"; expose: ["read"] } }>
`

function schemaAst(): ReturnType<typeof extractSchemaAstFromTypes> {
  const schemaPath = join(cwd, "schema.ts")
  writeFileSync(schemaPath, SCHEMA, "utf8")
  return extractSchemaAstFromTypes(schemaPath, cwd)
}

const link: ProjectLink = {
  version: 1,
  kind: "cloud",
  projectRef: "acme",
  defaultEnvironment: "production",
  environments: { production: { name: "production", apiUrl: "https://acme.supatype.io", linkedAt: "2026-11-29T00:00:00.000Z" } },
}

const target: DeployTarget = { mode: "cloud", environment: "production", projectRef: "acme", apiBaseUrl: "", apiPrefix: "/platform/v1", link }

describe("a push to a linked project", () => {
  it("says the app MCP is on at the project's API address, with its models and tools", async () => {
    const config = projectConfig({ mcp: { app: { enabled: true } } })
    await finishTargetPush({ cwd, config, target, ast: schemaAst() }, { status: "applied" }, false)
    expect(said.join("\n")).toContain("App MCP: on at https://acme.supatype.io/mcp/v1, 1 model, 3 tools")
  })

  it("says it is off when the config does not turn it on", async () => {
    await finishTargetPush({ cwd, config: projectConfig(), target, ast: schemaAst() }, { status: "applied" }, false)
    expect(said.join("\n")).toContain("App MCP: off")
  })
})

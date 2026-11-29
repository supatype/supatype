import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type IncomingMessage, type Server } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DeployTarget } from "../src/resolve-target.js"
import { requireTarget } from "./support/deploy-target.js"
import type { ProjectDiff } from "../src/commands/diff.js"
import { projectConfig } from "./support/project-config.js"
import { emptyAst } from "./support/schema-ast.js"
import { portOf } from "./support/ports.js"

const calls = vi.hoisted(() => [] as string[])
const targetRef = vi.hoisted(() => ({ current: undefined as DeployTarget | undefined }))

vi.mock("../src/resolve-target.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/resolve-target.js")>()
  return {
    ...actual,
    schemaPgSchema: () => "public",
    targetHookSupport: async () => ({ files: "entry", keep: false }),
    targetSchemaPush: async () => {
      calls.push("schema")
      return { message: "Migration applied." }
    },
  }
})
vi.mock("../src/commands/push.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/commands/push.js")>()
  return {
    ...actual,
    pushConfig: () => projectConfig(),
    pushAst: () => ({ models: [] }),
    pushRoute: () => ({ kind: "target", target: targetRef.current }),
    databaseGaps: async () => [],
  }
})
vi.mock("../src/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/config.js")>()
  return { ...actual, loadConfig: () => projectConfig(), loadSchemaAst: () => ({ models: [] }) }
})
vi.mock("../src/type-generation.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/type-generation.js")>()
  return { ...actual, writeGeneratedTypes: async () => [] }
})
vi.mock("../src/auth-settings-push.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/auth-settings-push.js")>()
  return { ...actual, assertCloudAuthSettings: () => undefined }
})

const { defaultPushDeps } = await import("../src/push-project.js")

/** The MCP push tool checks the hooks with Cloud before the schema, as `supatype push` does. */
let server: Server
let cwd = ""
let checkAnswer: { status: number; body: unknown }
const bodies: { check?: string; deploy?: string } = {}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let text = ""
    req.on("data", (chunk: Buffer) => (text += chunk.toString()))
    req.on("end", () => resolve(text))
  })
}

beforeEach(async () => {
  cwd = mkdtempSync(join(tmpdir(), "supatype-push-project-hooks-"))
  mkdirSync(join(cwd, "schema"))
  writeFileSync(join(cwd, "schema", "index.ts"), "export {}")
  calls.length = 0
  delete bodies.check
  delete bodies.deploy
  checkAnswer = { status: 200, body: { ok: true } }
  server = createServer((req, res) => {
    void readBody(req).then((text) => {
      const url = req.url ?? ""
      const route = url.endsWith("/hooks/check") ? "check" : url.endsWith("/hooks/deploy") ? "deploy" : "other"
      if (route !== "other") calls.push(route)
      if (route !== "other") bodies[route] = text
      const answer = route === "check" ? checkAnswer : { status: 200, body: {} }
      res.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  targetRef.current = { mode: "cloud", environment: "staging", projectRef: "demo", apiBaseUrl: `http://127.0.0.1:${portOf(server)}`, apiPrefix: "/api/v1", token: "t", link: null }
  vi.spyOn(console, "log").mockImplementation(() => undefined)
  vi.spyOn(console, "error").mockImplementation(() => undefined)
})

afterEach(() => {
  server.close()
  rmSync(cwd, { recursive: true, force: true })
  vi.restoreAllMocks()
  process.exitCode = undefined
})

const project = (): ProjectDiff => ({ diff: { operations: [] }, target: requireTarget(targetRef.current), cwd, config: projectConfig(), ast: emptyAst() })
const apply = () => defaultPushDeps.apply(project(), { force: false, env: "staging" })

describe("the MCP push and the hooks check", () => {
  it("checks, applies the schema, then deploys the same body", async () => {
    await apply()
    expect(calls).toEqual(["check", "schema", "deploy"])
    expect(bodies.check).toBe(bodies.deploy)
  })

  it("throws the server's message and never applies the schema when the check refuses", async () => {
    checkAnswer = { status: 400, body: { error: "limit_exceeded", message: "Staging allows 20 hooks.", statusCode: 400 } }
    await expect(apply()).rejects.toThrow(/Staging allows 20 hooks\..*Nothing was changed/s)
    expect(calls).toEqual(["check"])
  })

  it("carries on when Cloud has no check route (404)", async () => {
    checkAnswer = { status: 404, body: { message: "Route not found" } }
    await apply()
    expect(calls).toEqual(["check", "schema", "deploy"])
  })
})

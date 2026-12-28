import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type IncomingMessage, type Server } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Command } from "commander"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isJsonObject } from "@supatype/shared"
import { projectConfig } from "./support/project-config.js"
import { portOf } from "./support/ports.js"

/**
 * Two pushes at the same moment: the second was planned on a database the first has since changed,
 * so applying it would undo the first. A push says which migration was the newest when it was
 * planned, and the engine, holding its lock, refuses when another is.
 */
vi.mock("../src/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/config.js")>()),
  loadConfig: () => projectConfig(),
  loadSchemaAst: () => ({ version: 2, models: [], storageBuckets: [] }),
}))
vi.mock("../src/model-hooks.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/model-hooks.js")>()),
  validateModelHooks: () => [],
  validateModelValidators: () => [],
  syncManifestHooks: () => false,
  writeHooksModule: () => null,
}))
vi.mock("../src/service-role-check.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/service-role-check.js")>()),
  checkServiceRoleRoutes: () => ({ warnings: [], missing: [] }),
  serviceRoleProblemLines: () => [],
}))
vi.mock("../src/engine-floor.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/engine-floor.js")>()),
  assertEngineSupportsSchema: () => undefined,
}))
vi.mock("../src/type-generation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/type-generation.js")>()),
  writeGeneratedTypes: async () => [],
}))
vi.mock("../src/rest-ready.js", () => ({ waitForRestReady: async () => true }))
vi.mock("../src/ui/progress.js", () => ({ withSpinner: (_: string, run: () => unknown) => run() }))

const { rootProgram } = await import("../src/cli.js")
const { registerPush } = await import("../src/commands/push.js")
const { pushSchemaToLinkedProject } = await import("../src/commands/cloud.js")
const { defaultPushDeps, pushProject } = await import("../src/push-project.js")
const { forgetServerCapabilities } = await import("../src/resolve-target.js")
const { endpointToArgs } = await import("../src/engine-client.js")

interface Row {
  name: string
  status?: string
  rolledBack?: boolean
}

let server: Server
let dir = ""
let originalCwd = ""
let said: string[] = []
let history: Row[] = []
let features: string[] = []
let listFails = false
/** Runs as the diff is answered: another push landing between the plan and the apply. */
let duringDiff: () => void = () => undefined
let sent: Array<Record<string, unknown>> = []
let applied = 0

const newest = (): string | undefined => history.find((row) => (row.status ?? "applied") === "applied" && row.rolledBack !== true)?.name

const listed = () =>
  history.map((row, index) => ({
    id: 100 - index,
    name: row.name,
    hash: "h",
    appliedAt: "2026-12-26 10:00:00+00",
    rolledBack: row.rolledBack ?? false,
    engineVersion: "0.18.0",
    status: row.status ?? "applied",
  }))

/** The push route as a control plane with the engine behind it answers it. */
function answerPush(body: Record<string, unknown>): { status: number; body: unknown } {
  sent.push(body)
  const expected = body["expect_latest"]
  const moved = (typeof expected === "string" && expected !== newest()) || (body["expect_no_migrations"] === true && newest() !== undefined)
  if (moved) {
    const reason = "expected_latest_mismatch"
    return { status: 409, body: { error: reason, code: reason, reason, message: "The history changed", expected: expected ?? null, actual: newest() ?? null } }
  }
  applied += 1
  return { status: 200, body: { data: { status: "applied", name: "mine", message: "Migration applied." } } }
}

function answer(url: string, body: Record<string, unknown>): { status: number; body: unknown } {
  if (url.endsWith("/schema/capabilities")) return { status: 200, body: { data: { features } } }
  if (url.endsWith("/schema/migrations")) return listFails ? { status: 500, body: { message: "no list" } } : { status: 200, body: { data: listed() } }
  if (url.endsWith("/schema/last-push")) return { status: 404, body: { message: "not found" } }
  if (url.endsWith("/schema/push")) return answerPush(body)
  if (url.endsWith("/schema/diff")) {
    duringDiff()
    return { status: 200, body: { data: { operations: [{ type: "add_column", table: "a", column: "b", risk: "safe" }] } } }
  }
  return { status: 200, body: { data: {} } }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let text = ""
    req.on("data", (chunk: Buffer) => (text += chunk.toString()))
    req.on("end", () => resolve(text))
  })
}

function bodyOf(text: string): Record<string, unknown> {
  const body: unknown = text === "" ? {} : JSON.parse(text)
  return isJsonObject(body) ? body : {}
}

function link(environment: string): void {
  const url = `http://127.0.0.1:${portOf(server)}`
  const entry = { name: environment, apiUrl: url, token: "t", linkedAt: "x" }
  const project = { version: 1, kind: "cloud", projectRef: "acme", defaultEnvironment: environment, linkedAt: "x", environments: { [environment]: entry } }
  mkdirSync(".supatype", { recursive: true })
  writeFileSync(join(".supatype", "link.json"), JSON.stringify({ ...project, token: "pat", orgId: "org1", cloudApiUrl: url }))
}

async function push(...args: string[]): Promise<string> {
  const program = rootProgram().exitOverride()
  registerPush(program as Command)
  await program.parseAsync(["node", "supatype", "push", "--yes", ...args]).catch((err: unknown) => void said.push(String(err)))
  return said.join("\n")
}

beforeEach(async () => {
  originalCwd = process.cwd()
  dir = mkdtempSync(join(tmpdir(), "supatype-push-concurrent-"))
  process.chdir(dir)
  mkdirSync("schema")
  writeFileSync(join("schema", "index.ts"), "export {}")
  history = [{ name: "base" }]
  features = ["expect_latest"]
  listFails = false
  duringDiff = () => undefined
  sent = []
  said = []
  applied = 0
  forgetServerCapabilities()
  server = createServer((req, res) => {
    void readBody(req).then((text) => {
      const reply = answer((req.url ?? "").split("?")[0] ?? "", bodyOf(text))
      res.writeHead(reply.status, { "content-type": "application/json" }).end(JSON.stringify(reply.body))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  link("production")
  const sink = (...args: unknown[]) => void said.push(args.map(String).join(" "))
  for (const stream of ["log", "error", "warn"] as const) vi.spyOn(console, stream).mockImplementation(sink)
  vi.spyOn(process, "exit").mockImplementation((code) => {
    process.exitCode = code ?? 0
    throw new Error("exit")
  })
})

afterEach(() => {
  server.close()
  vi.restoreAllMocks()
  process.chdir(originalCwd)
  rmSync(dir, { recursive: true, force: true })
  process.exitCode = undefined
})

describe("supatype push when another push lands after its diff", () => {
  it("applies nothing, names the push that landed and says to run again", async () => {
    duringDiff = () => void history.unshift({ name: "theirs" })
    const output = await push()
    expect(applied).toBe(0)
    expect(process.exitCode).toBe(1)
    expect(output).toContain("theirs")
    expect(output).toContain("Nothing was applied")
    expect(output).toContain("supatype push")
  })

  it("is not lifted by --force-over-newer, which answers a push the person was shown", async () => {
    duringDiff = () => void history.unshift({ name: "theirs" })
    await push("--force-over-newer")
    expect(applied).toBe(0)
  })

  it("catches the first push to an empty database", async () => {
    history = []
    duringDiff = () => void history.unshift({ name: "theirs" })
    await push()
    expect(sent[0]).toMatchObject({ expect_no_migrations: true })
    expect(applied).toBe(0)
  })
})

describe("what a push expects", () => {
  it("is the newest applied migration, past failed, refused and rolled back ones", async () => {
    history = [{ name: "f", status: "failed" }, { name: "r", status: "refused" }, { name: "undone", rolledBack: true }, { name: "base" }]
    await push()
    expect(sent[0]).toMatchObject({ expect_latest: "base" })
    expect(applied).toBe(1)
  })

  it.each([
    ["a server that does not list the feature", () => void (features = [])],
    ["a history that cannot be read", () => void (listFails = true)],
    ["a preview, which several branches push to", () => link("preview")],
  ])("is nothing for %s, and the push goes on", async (_, arrange) => {
    arrange()
    await push()
    expect(applied).toBe(1)
    expect(sent[0]).not.toHaveProperty("expect_latest")
    expect(sent[0]).not.toHaveProperty("expect_no_migrations")
  })

  it("is sent by supatype deploy and the MCP push tool too", async () => {
    await pushSchemaToLinkedProject(dir, { env: "production" })
    expect(sent[0]).toMatchObject({ expect_latest: "base" })
    duringDiff = () => void history.unshift({ name: "theirs" })
    const outcome = await pushProject(dir, { confirmDestructive: true }, defaultPushDeps)
    expect(outcome).toMatchObject({ status: "refused", reason: "database-moved" })
    expect(applied).toBe(1)
  })

  it("reaches an engine run here as its flags", () => {
    const files = { reqFile: "req.json" }
    expect(endpointToArgs("/push", { expect_latest: "base" }, files).join(" ")).toContain("--expect-latest base")
    expect(endpointToArgs("/push", { expect_no_migrations: true }, files)).toContain("--expect-no-migrations")
    expect(endpointToArgs("/push", {}, files).join(" ")).not.toContain("--expect")
  })
})

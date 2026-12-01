import { beforeEach, describe, expect, it, vi } from "vitest"
import { isArrayOf, isString } from "@supatype/shared"
import type { DiffStep } from "../src/commands/diff.js"
import type { DiffResult } from "../src/engine-client.js"
import { expectShape } from "./support/json.js"
import { fixtureProject } from "./support/mcp-fixture.js"

const isDiffStep = (value: unknown): value is DiffStep => typeof value === "function"

const diffProject = vi.hoisted(() => vi.fn())
const generateTypes = vi.hoisted(() => vi.fn())
const askDocker = vi.hoisted(() => vi.fn())

vi.mock("../src/commands/diff.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/commands/diff.js")>()),
  diffProject,
}))
vi.mock("../src/commands/generate.js", () => ({ generateTypes }))
vi.mock("../src/docker-exec.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/docker-exec.js")>()),
  askDocker,
}))
vi.mock("../src/compose-services.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/compose-services.js")>()),
  composeContext: () => ({ projectName: "demo", projectRoot: "/p", composePath: "/p/compose.yml" }),
  composeServiceNames: async () => ["db", "server"],
}))

const { getDiff, getDocs, getLogs, getSchema, getStatus, previewAppMcp, runGenerateTypes } = await import("../src/mcp/tools.js")

beforeEach(() => {
  vi.clearAllMocks()
})

describe("get_schema", () => {
  it("summarises the models, fields and access rules of a project", () => {
    const schema = getSchema(fixtureProject())
    const post = schema.models.find((m) => m.name === "Post")
    expect(post?.fields.map((f) => f.name)).toEqual(["id", "title", "authorId"])
    expect(post?.fields.find((f) => f.name === "title")?.kind).toBe("text")
    expect(post?.access["update"]).toEqual({ type: "owner", field: "authorId" })
    expect(post?.access["read"]).toEqual({ type: "public" })
  })

  it("throws when the folder has no project", () => {
    expect(() => getSchema(fixtureProject() + "-missing")).toThrow()
  })
})

describe("diff", () => {
  const plan = (risk: "safe" | "destructive"): DiffResult => ({
    operations: [{ type: "drop_column", risk }],
    warnings: ["careful"],
  })

  it("returns the operations and warnings, and flags a destructive plan", async () => {
    diffProject.mockResolvedValue({ diff: plan("destructive"), target: { mode: "local", environment: "local" } })
    const report = await getDiff("/p", "staging")
    expect(report.destructive).toBe(true)
    expect(report.warnings).toEqual(["careful"])
    expect(report.target).toEqual({ mode: "local", environment: "local" })
    expect(diffProject).toHaveBeenCalledWith("/p", { env: "staging" }, expect.any(Function))
  })

  it("runs every step silently, with no spinner", async () => {
    diffProject.mockResolvedValue({ diff: plan("safe"), target: { mode: "local", environment: "local" } })
    expect((await getDiff("/p")).destructive).toBe(false)
    const step = expectShape(diffProject.mock.calls[0]?.[2], isDiffStep)
    await expect(step("Computing diff", async () => 7)).resolves.toBe(7)
  })
})

describe("status", () => {
  it("reports a local stack section and no linked target for an unlinked project", async () => {
    askDocker.mockResolvedValue({ status: 0, stdout: "", stderr: "", timedOut: false, missing: false })
    const status = await getStatus(fixtureProject())
    expect(status.linked).toBeUndefined()
    expect(status.local).toMatchObject({ compose: true, projectName: "demo", services: [], runningCount: 0 })
  })
})

describe("generate_types", () => {
  it("returns what was written", async () => {
    generateTypes.mockResolvedValue(["Types written to types.ts"])
    await expect(runGenerateTypes("/p")).resolves.toEqual({ written: ["Types written to types.ts"] })
    expect(generateTypes).toHaveBeenCalledWith("/p")
  })
})

describe("logs", () => {
  const answered = { status: 0, stdout: "db  | ready\n", stderr: "", timedOut: false, missing: false }

  it("asks for a bounded tail and never follows", async () => {
    askDocker.mockResolvedValue(answered)
    const report = await getLogs("/p", { service: "db", since: "10m", tail: 50 })
    const args = expectShape(askDocker.mock.calls[0]?.[0], isArrayOf(isString))
    expect(args).toEqual(expect.arrayContaining(["logs", "--tail", "50", "--since", "10m", "db"]))
    expect(args).not.toContain("--follow")
    expect(report.output).toBe("db  | ready\n")
  })

  it("caps the tail it will ask for", async () => {
    askDocker.mockResolvedValue(answered)
    await getLogs("/p", { tail: 1_000_000 })
    expect(askDocker.mock.calls[0]?.[0]).toEqual(expect.arrayContaining(["--tail", "1000"]))
  })

  it("refuses a service the stack does not have, naming the ones it has", async () => {
    await expect(getLogs("/p", { service: "nope" })).rejects.toThrow("Unknown service: nope")
    expect(askDocker).not.toHaveBeenCalled()
  })

  it("carries Docker's own message when compose fails", async () => {
    askDocker.mockResolvedValue({ ...answered, status: 1, stderr: "no configuration file provided" })
    await expect(getLogs("/p", {})).rejects.toThrow("no configuration file provided")
  })
})

describe("search_docs", () => {
  it("returns the matching sections of the bundled docs", () => {
    const { results } = getDocs("realtime presence broadcast")
    expect(results.length).toBeGreaterThan(0)
  })
})

describe("preview_app_mcp", () => {
  const SCHEMA = `import type { LoggedIn, Model, Owner, SupatypeAuthUserId, UUID } from "@supatype/types"

export type Task = Model<{ id: UUID; owner_id: SupatypeAuthUserId; title: string }, {
  access: { read: Owner<"owner_id">; create: Owner<"owner_id"> }
  mcp: { description: "A to-do item"; expose: ["read", "create"]; toolPrefix: "task" }
}>

export type Note = Model<{ id: UUID; body: string }, { access: { read: LoggedIn } }>
`
  const config = (mcp: string): string => `export default {
  project: { name: "mcp-fixture" },
  database: { provider: "docker" },
  server: { mode: "dev" },
  app: { mode: "none" },
  ${mcp}
}
`

  it("lists the tools the app MCP would serve from the local schema, and the models behind them", () => {
    const preview = previewAppMcp(fixtureProject({ schema: SCHEMA, config: config("mcp: { app: { enabled: true, name: 'Acme' } },") }))
    expect(preview.enabled).toBe(true)
    expect(preview.name).toBe("Acme")
    expect(preview.tools.map((tool) => tool.name)).toEqual(["whoami", "task_list", "task_get", "task_create"])
    expect(preview.toolCount).toBe(4)
    expect(preview.maxOutputBytes).toBe(131072)
    const list = preview.tools.find((tool) => tool.name === "task_list")
    expect(Object.keys(list?.inputSchema.properties ?? {})).toContain("cursor")
    expect(Object.keys(list?.outputSchema?.properties ?? {})).toContain("nextCursor")
    expect(list?.outputSchema?.properties["records"]?.items?.properties?.["title"]).toEqual({ type: ["string", "null"] })
    expect(preview.models).toEqual([{ model: "Task", toolPrefix: "task", operations: ["read", "create"], fields: ["id", "owner_id", "title"] }])
    expect(preview.warnings).toEqual([])
    expect(preview.tools.find((tool) => tool.name === "task_create")?.inputSchema.required).toEqual(["title"])
  })

  it("previews what would be served even when the config has not turned it on, and says so", () => {
    const preview = previewAppMcp(fixtureProject({ schema: SCHEMA }))
    expect(preview.enabled).toBe(false)
    expect(preview.tools.map((tool) => tool.name)).toContain("task_list")
    expect(preview.warnings).toEqual(["mcp.app.enabled is not true in supatype.config.ts, so a push will not serve these tools until you turn it on."])
  })

  it("is just whoami for a project with no mcp block, and says the server would answer with no tools", () => {
    const preview = previewAppMcp(fixtureProject({ config: config("mcp: { app: { enabled: true } },") }))
    expect(preview.tools.map((tool) => tool.name)).toEqual(["whoami"])
    expect(preview.warnings).toEqual(["mcp.app.enabled is true but no model has an `mcp` block, so the app MCP answers with no tools."])
  })

  it("refuses a schema whose mcp block push would refuse, naming the model", () => {
    const bad = SCHEMA.replace('expose: ["read", "create"]', 'expose: ["read", "delete"]')
    expect(() => previewAppMcp(fixtureProject({ schema: bad }))).toThrow('Model "Task": exposes delete over MCP but has no delete rule')
  })
})

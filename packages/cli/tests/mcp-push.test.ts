import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { isArrayOf, isShape, isString, isUnknown } from "@supatype/shared"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EngineError, type DiffResult } from "../src/engine-client.js"
import { createMcpServer, keepStdoutForProtocol } from "../src/mcp/server.js"
import { DatabaseNotReady, isProductionTarget, pushProject, type PushDeps, type PushOutcome } from "../src/push-project.js"
import { fixtureProject } from "./support/mcp-fixture.js"
import { projectConfig } from "./support/project-config.js"
import { emptyAst } from "./support/schema-ast.js"
import { expectShape } from "./support/json.js"

type Project = Awaited<ReturnType<PushDeps["diff"]>>

const plan = (risk: "safe" | "destructive"): DiffResult => ({
  operations: [{ type: "drop_column", risk }],
  warnings: ["careful"],
})

/** A diff of `risk` read from `target`, as `diffProject` answers it. */
function projectDiff(risk: "safe" | "destructive", target: Project["target"]): Project {
  return { diff: plan(risk), target, cwd: "/p", config: projectConfig(), ast: emptyAst() }
}

const isStatus = isShape({ status: isString })
const isRefusal = isShape({ status: isString, reason: isString, flag: isString, operations: isArrayOf(isUnknown) })

const LOCAL = { mode: "local", environment: "local" } as const
const PRODUCTION = { mode: "cloud", environment: "production" } as const
const STAGING = { mode: "cloud", environment: "staging" } as const

interface Fakes {
  deps: PushDeps
  apply: ReturnType<typeof vi.fn<PushDeps["apply"]>>
}

function fakes(project: Project): Fakes {
  const apply = vi.fn<PushDeps["apply"]>(async () => ({ message: "Migration applied.", stepFailed: false }))
  return { deps: { diff: async () => project, apply }, apply }
}

function refused(outcome: PushOutcome): Extract<PushOutcome, { status: "refused" }> {
  if (outcome.status !== "refused") throw new Error(`expected a refusal, got ${outcome.status}`)
  return outcome
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("push: what needs a flag", () => {
  it("applies a diff with no destructive operation, directly", async () => {
    const { deps, apply } = fakes(projectDiff("safe", LOCAL))
    const outcome = await pushProject(fixtureProject(), {}, deps)
    expect(outcome.status).toBe("applied")
    expect(apply).toHaveBeenCalledTimes(1)
    if (outcome.status === "applied") {
      expect(outcome.operations).toHaveLength(1)
      expect(outcome.warnings).toEqual(["careful"])
      expect(outcome.target).toEqual({ mode: "local", environment: "local" })
      expect(outcome.message).toBe("Migration applied.")
    }
  })

  it("refuses a destructive diff, returns it, and names the flag", async () => {
    const { deps, apply } = fakes(projectDiff("destructive", LOCAL))
    const outcome = refused(await pushProject(fixtureProject(), {}, deps))
    expect(apply).not.toHaveBeenCalled()
    expect(outcome.reason).toBe("destructive")
    expect(outcome.flag).toBe("confirmDestructive")
    expect(outcome.message).toContain("confirmDestructive")
    expect(outcome.operations).toHaveLength(1)
    expect(outcome.destructive).toBe(true)
  })

  it("applies a destructive diff when the call carries confirmDestructive", async () => {
    const { deps, apply } = fakes(projectDiff("destructive", LOCAL))
    const outcome = await pushProject(fixtureProject(), { confirmDestructive: true }, deps)
    expect(outcome.status).toBe("applied")
    expect(apply).toHaveBeenCalledWith(expect.anything(), { force: true })
  })

  it("never forces a push the call did not confirm", async () => {
    const { deps, apply } = fakes(projectDiff("safe", LOCAL))
    await pushProject(fixtureProject(), {}, deps)
    expect(apply).toHaveBeenCalledWith(expect.anything(), { force: false })
  })

  it("refuses a push to a linked production environment even when the diff is safe", async () => {
    const { deps, apply } = fakes(projectDiff("safe", PRODUCTION))
    const outcome = refused(await pushProject(fixtureProject(), {}, deps))
    expect(apply).not.toHaveBeenCalled()
    expect(outcome.reason).toBe("production")
    expect(outcome.flag).toBe("confirmDestructive")
    expect(outcome.message).toContain("confirmDestructive")
    expect(outcome.destructive).toBe(false)
    expect(outcome.operations).toHaveLength(1)
  })

  it("applies a push to production when the call carries confirmDestructive", async () => {
    const { deps, apply } = fakes(projectDiff("safe", PRODUCTION))
    expect((await pushProject(fixtureProject(), { confirmDestructive: true }, deps)).status).toBe("applied")
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it("does not take another linked environment for production", async () => {
    const { deps, apply } = fakes(projectDiff("safe", STAGING))
    expect((await pushProject(fixtureProject(), {}, deps)).status).toBe("applied")
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it("says both when a production push is also destructive", async () => {
    const { deps } = fakes(projectDiff("destructive", PRODUCTION))
    const outcome = refused(await pushProject(fixtureProject(), {}, deps))
    expect(outcome.reason).toBe("production")
    expect(outcome.destructive).toBe(true)
    expect(outcome.message).toMatch(/destructive/)
  })
})

describe("push: what the engine refuses", () => {
  it("returns unmanaged tables as a refusal the agent can relay, not an error", async () => {
    const { deps, apply } = fakes(projectDiff("safe", LOCAL))
    apply.mockRejectedValue(new EngineError("refused", "/push", 1, JSON.stringify({ status: "refused", reason: "unmanaged_model_tables", tables: ["orders"] }), "unmanaged_model_tables"))
    const outcome = refused(await pushProject(fixtureProject(), {}, deps))
    expect(outcome.reason).toBe("unmanaged-tables")
    expect(outcome.tables).toEqual(["orders"])
    expect(outcome.message).toContain("orders")
    expect(outcome.flag).toBeUndefined()
  })

  it("returns a database that is missing what Supatype needs as a refusal, with what is missing", async () => {
    const { deps, apply } = fakes(projectDiff("safe", { mode: "direct", environment: "direct" }))
    apply.mockRejectedValue(new DatabaseNotReady(["  The pgcrypto extension is not installed."]))
    const outcome = refused(await pushProject(fixtureProject(), {}, deps))
    expect(outcome.reason).toBe("database-not-ready")
    expect(outcome.gaps).toEqual(["  The pgcrypto extension is not installed."])
    expect(outcome.message).toContain("Nothing was applied")
    expect(outcome.flag).toBeUndefined()
  })

  it("rethrows a failure that is not a refusal", async () => {
    const { deps, apply } = fakes(projectDiff("safe", LOCAL))
    apply.mockRejectedValue(new Error("connection refused"))
    await expect(pushProject(fixtureProject(), {}, deps)).rejects.toThrow("connection refused")
  })
})

describe("isProductionTarget", () => {
  it("is a linked cloud or self-host environment named production", () => {
    expect(isProductionTarget({ mode: "cloud", environment: "production" })).toBe(true)
    expect(isProductionTarget({ mode: "self-host", environment: "Production" })).toBe(true)
    expect(isProductionTarget({ mode: "cloud", environment: "staging" })).toBe(false)
    expect(isProductionTarget({ mode: "local", environment: "production" })).toBe(false)
    expect(isProductionTarget({ mode: "direct", environment: "production" })).toBe(false)
  })
})

describe("push over the protocol", () => {
  let open: Client | undefined
  let restore: (() => void) | undefined

  afterEach(async () => {
    restore?.()
    restore = undefined
    await open?.close()
    open = undefined
  })

  async function connect(cwd: string, deps: PushDeps): Promise<Client> {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    const server = createMcpServer(cwd, { push: deps })
    const client = new Client({ name: "test", version: "0.0.0" })
    await Promise.all([server.connect(serverSide), client.connect(clientSide)])
    return client
  }

  it("is listed as destructive and not read only", async () => {
    open = await connect(fixtureProject(), fakes(projectDiff("safe", LOCAL)).deps)
    const push = (await open.listTools()).tools.find((t) => t.name === "push")
    expect(push?.annotations?.destructiveHint).toBe(true)
    expect(push?.annotations?.readOnlyHint).toBe(false)
  })

  it("returns a refusal as structured content, not an error", async () => {
    open = await connect(fixtureProject(), fakes(projectDiff("destructive", LOCAL)).deps)
    const result = await open.callTool({ name: "push", arguments: {} })
    expect(result["isError"]).toBeFalsy()
    const content = expectShape(result["structuredContent"], isRefusal)
    expect(content).toMatchObject({ status: "refused", reason: "destructive", flag: "confirmDestructive" })
    expect(content.operations).toHaveLength(1)
  })

  it("passes confirmDestructive through and applies", async () => {
    const { deps, apply } = fakes(projectDiff("destructive", LOCAL))
    open = await connect(fixtureProject(), deps)
    const result = await open.callTool({ name: "push", arguments: { confirmDestructive: true } })
    expect(expectShape(result["structuredContent"], isStatus).status).toBe("applied")
    expect(apply).toHaveBeenCalledWith(expect.anything(), { force: true })
  })

  it("writes nothing to stdout while the push runs, whatever the code it calls prints", async () => {
    const { deps, apply } = fakes(projectDiff("safe", LOCAL))
    apply.mockImplementation(async () => {
      console.log("Applying migration")
      console.info("Generating types")
      return { message: "Migration applied.", stepFailed: false }
    })
    open = await connect(fixtureProject(), deps)
    restore = keepStdoutForProtocol()
    const stdout = vi.spyOn(process.stdout, "write")
    const stderr = vi.spyOn(console, "error").mockImplementation(() => undefined)
    await open.callTool({ name: "push", arguments: {} })
    expect(stdout).not.toHaveBeenCalled()
    expect(stderr).toHaveBeenCalledWith("Applying migration")
    stdout.mockRestore()
    stderr.mockRestore()
  })
})

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type IncomingMessage, type Server } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DeployTarget } from "../src/resolve-target.js"
import { requireTarget } from "./support/deploy-target.js"
import { projectConfig } from "./support/project-config.js"
import { portOf } from "./support/ports.js"

const calls = vi.hoisted(() => [] as string[])
const targetRef = vi.hoisted(() => ({ current: undefined as DeployTarget | undefined }))

vi.mock("../src/resolve-target.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/resolve-target.js")>()
  return {
    ...actual,
    targetListMigrations: async () => [],
    resolveTarget: () => targetRef.current,
    schemaPgSchema: () => "public",
    targetHookSupport: async () => ({ files: "entry", keep: false }),
    targetSchemaPush: async () => {
      calls.push("schema")
      return { message: "Migration applied." }
    },
  }
})
vi.mock("../src/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/config.js")>()
  return { ...actual, loadConfig: () => projectConfig(), loadSchemaAst: () => ({ models: [] }) }
})

const { pushSchemaToLinkedProject } = await import("../src/commands/cloud.js")

/**
 * A push to Cloud asks it to check the hooks before the schema is applied, so a hooks deploy over the
 * environment's capacity stops the push with nothing changed, rather than after the schema is in.
 */
interface Answer {
  status: number
  body: unknown
}
const bodies: { check?: string; deploy?: string } = {}
let server: Server
let cwd = ""
let output: string[]
let answerCheck: (() => Answer) | "drop"

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let text = ""
    req.on("data", (chunk: Buffer) => (text += chunk.toString()))
    req.on("end", () => resolve(text))
  })
}

beforeEach(async () => {
  cwd = mkdtempSync(join(tmpdir(), "supatype-hooks-check-"))
  mkdirSync(join(cwd, "schema"))
  writeFileSync(join(cwd, "schema", "index.ts"), "export {}")
  calls.length = 0
  output = []
  delete bodies.check
  delete bodies.deploy
  process.exitCode = undefined
  answerCheck = () => ({ status: 200, body: { ok: true } })
  server = createServer((req, res) => {
    void readBody(req).then((text) => {
      const route = (req.url ?? "").endsWith("/hooks/check") ? "check" : (req.url ?? "").endsWith("/hooks/deploy") ? "deploy" : "other"
      calls.push(route)
      if (route === "other") return res.writeHead(200, { "content-type": "application/json" }).end("{}")
      bodies[route] = text
      if (route === "check" && answerCheck === "drop") return void req.socket.destroy()
      const answer = route === "check" && answerCheck !== "drop" ? answerCheck() : { status: 200, body: {} }
      res.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  targetRef.current = { mode: "cloud", environment: "staging", projectRef: "demo", apiBaseUrl: `http://127.0.0.1:${portOf(server)}`, apiPrefix: "/api/v1", token: "t", link: null }
  const sink = (...args: unknown[]) => void output.push(args.map(String).join(" "))
  vi.spyOn(console, "log").mockImplementation(sink)
  vi.spyOn(console, "error").mockImplementation(sink)
  vi.spyOn(console, "warn").mockImplementation(sink)
})

afterEach(() => {
  server.close()
  rmSync(cwd, { recursive: true, force: true })
  vi.restoreAllMocks()
  process.exitCode = undefined
})

const run = () => pushSchemaToLinkedProject(cwd, { force: true, env: "staging" })

/** What a person sees on each stream when the check refuses: each stream on its own, not one merged sink. */
async function streamsOfRefusedPush(runIt: () => Promise<unknown>): Promise<{ out: string; err: string }> {
  vi.restoreAllMocks()
  let out = ""
  let err = ""
  // The CLI writes through console.log (stdout) and console.error (stderr): kept apart here.
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void (out += `${args.join(" ")}
`))
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void (err += `${args.join(" ")}
`))
  await runIt()
  vi.restoreAllMocks()
  return { out, err }
}

describe("what the person sees when the check refuses", () => {
  beforeEach(() => {
    answerCheck = () => ({ status: 400, body: { error: "limit_exceeded", message: "Staging allows 20 hooks.", statusCode: 400 } })
  })

  it("deploy: both lines are on stderr, together", async () => {
    const { err } = await streamsOfRefusedPush(run)
    expect(err).toContain("was stopped before the schema was applied: ")
    expect(err).toContain("Staging allows 20 hooks.")
    expect(err).toContain("Nothing was changed.")
  })

  it("push: both lines are on stderr, together", async () => {
    const { checkHooksBeforeSchema } = await import("../src/commands/push.js")
    const { err, out } = await streamsOfRefusedPush(() =>
      checkHooksBeforeSchema(cwd, projectConfig(), requireTarget(targetRef.current), { models: [] }),
    )
    expect(err).toContain("Staging allows 20 hooks.")
    expect(err).toContain("Nothing was changed.")
    expect(out).not.toContain("Nothing was changed")
  })
})

describe("the hooks check before the schema", () => {
  it("checks, then applies the schema, then deploys, when the check is ok", async () => {
    await run()
    expect(calls).toEqual(["check", "schema", "deploy"])
    expect(process.exitCode).toBeUndefined()
  })

  it("sends the check the body the deploy sends", async () => {
    await run()
    expect(bodies.check).toBeDefined()
    expect(bodies.check).toBe(bodies.deploy)
  })

  it("never applies the schema when the check refuses, and says nothing was changed", async () => {
    answerCheck = () => ({ status: 400, body: { error: "limit_exceeded", message: "Staging allows 20 hooks.", statusCode: 400 } })
    await run()
    expect(calls).toEqual(["check"])
    expect(process.exitCode).toBe(1)
    const said = output.join("\n")
    expect(said).toContain("Staging allows 20 hooks.")
    expect(said).toContain("Nothing was changed")
  })

  it("carries on as before when Cloud has no check route (404)", async () => {
    answerCheck = () => ({ status: 404, body: { error: "not_found", message: "Route not found", statusCode: 404 } })
    await run()
    expect(calls).toEqual(["check", "schema", "deploy"])
    expect(process.exitCode).toBeUndefined()
  })

  it("does not start the push when the check cannot be made (5xx)", async () => {
    answerCheck = () => ({ status: 503, body: { message: "down" } })
    await run()
    expect(calls).toEqual(["check"])
    expect(process.exitCode).toBe(1)
    expect(output.join("\n")).toMatch(/was not started/)
  })

  it("does not start the push when the connection fails", async () => {
    answerCheck = "drop"
    await run()
    expect(calls).toEqual(["check"])
    expect(process.exitCode).toBe(1)
    expect(output.join("\n")).toMatch(/was not started/)
  }, 30_000)
})

/**
 * `writeGeneratedTypes` with `admin: "fetch"` asks the engine for the admin document itself: of the
 * same engine that generates the types, so models.ts and the types describe one schema, and at the
 * same time as them, so reading it costs no extra wait. And writing a file with the text it already
 * holds leaves it alone, so a watcher on it does not see a change that is not one.
 */
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComposeEngine } from "../src/engine-client.js"

interface Call {
  engine: ComposeEngine | undefined
  endpoint: string
  release: () => void
}

const engine = vi.hoisted(() => ({ calls: [] as Call[], held: false }))

vi.mock("../src/stack-engine.js", () => ({
  engineRequestIn: (engineIn: ComposeEngine | undefined, endpoint: string): Promise<unknown> =>
    new Promise((resolve) => {
      const answer = endpoint === "/admin" ? { version: 1, models: [] } : { code: "export type Gen = 1\n" }
      const release = () => resolve(answer)
      engine.calls.push({ engine: engineIn, endpoint, release })
      if (!engine.held) release()
    }),
}))

const { writeGeneratedTypes, writeAstDerivedOutputs } = await import("../src/type-generation.js")

const IMAGE_ENGINE: ComposeEngine = {
  target: { cwd: "", project: "p", composePath: "", engineImage: "supatype/schema-engine:v0.8.0" },
  databaseUrl: "",
  capabilities: () => Promise.reject(new Error("not asked in this test")),
}
const PATHS = { typesPath: "types/database.ts", clientPath: "supatype/generated/index.d.ts" }

let cwd = ""
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "supatype-typegen-admin-"))
  engine.calls = []
  engine.held = false
})
afterEach(() => rmSync(cwd, { recursive: true, force: true }))

describe("writeGeneratedTypes asking for the admin document", () => {
  it("asks the engine that generates the types", async () => {
    await writeGeneratedTypes({ cwd, ast: { models: [] }, admin: "fetch", engine: IMAGE_ENGINE, ...PATHS })
    const admin = engine.calls.filter((call) => call.endpoint === "/admin")
    expect(admin).toHaveLength(1)
    for (const call of engine.calls) expect(call.engine, call.endpoint).toBe(IMAGE_ENGINE)
    expect(engine.calls.some((call) => call.endpoint === "/generate")).toBe(true)
  })

  it("asks while the types are still being generated, not after", async () => {
    engine.held = true
    const done = writeGeneratedTypes({ cwd, ast: { models: [] }, admin: "fetch", ...PATHS })
    await vi.waitFor(() => expect(engine.calls.map((call) => call.endpoint).sort()).toEqual(["/admin", "/generate"]))
    for (const call of engine.calls) call.release()
    engine.held = false
    await vi.waitFor(() => expect(engine.calls.length).toBeGreaterThan(2))
    for (const call of engine.calls) call.release()
    await done
    expect(readFileSync(join(cwd, "supatype/generated/models.ts"), "utf8")).toContain("export const models")
  })
})

describe("writing a generated file that is already up to date", () => {
  it("leaves its modification time alone", () => {
    const req = { cwd, ast: { models: [] }, ...PATHS }
    writeAstDerivedOutputs(req)
    const files = ["supatype/generated/index.d.ts", "supatype/generated/client.ts"].map((name) => join(cwd, name))
    const old = new Date("2020-01-01T00:00:00Z")
    for (const file of files) utimesSync(file, old, old)
    writeAstDerivedOutputs(req)
    for (const file of files) expect(statSync(file).mtimeMs, file).toBe(old.getTime())
  })
})

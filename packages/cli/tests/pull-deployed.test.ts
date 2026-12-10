import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { isNotFound, type AskProject } from "../src/deployed-ask.js"
import { differingMessage, filesThatDiffer, filesToPull, writePulled, type PullRoots } from "../src/pull-deployed.js"
import { packSchemaSources } from "../src/schema-sources.js"
import { TargetApiError } from "../src/target-client.js"

/** `supatype pull --deployed`: what it asks Cloud for, what it writes where, and when it refuses. */

let dir = ""
let roots: PullRoots

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supatype-pull-deployed-"))
  roots = { project: dir, hooks: join(dir, "hooks"), functions: join(dir, "functions") }
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** The snapshot Cloud keeps of a push: a tarball of the schema files, gzipped, base64. */
function snapshot(files: Record<string, string>): string {
  const stage = mkdtempSync(join(tmpdir(), "supatype-snapshot-"))
  try {
    const graphFiles = Object.entries(files).map(([relativePath, content], index) => {
      const absolutePath = join(stage, `f${index}`)
      writeFileSync(absolutePath, content)
      return { relativePath, absolutePath, sha256: "x", bytes: content.length }
    })
    return gzipSync(packSchemaSources({ entryPoint: "schema/index.ts", files: graphFiles })).toString("base64")
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

const manifest = { version: 1, format: "tar+gzip", entryPoint: "schema/index.ts", fileCount: 1, uncompressedBytes: 1, compressedBytes: 1, files: [{ path: "schema/index.ts", sha256: "x", bytes: 1 }] }

interface Cloud {
  lastPush?: unknown
  hooks?: unknown
  functions?: unknown
  sources?: Record<string, unknown>
  functionSources?: Record<string, unknown>
}

/** A fake Cloud: answers by path, 404 for what it does not hold, and keeps every path asked. */
function fakeCloud(cloud: Cloud): { ask: AskProject; asked: string[] } {
  const asked: string[] = []
  const answers: Array<[string, unknown]> = [
    ["/schema/last-push", cloud.lastPush],
    ["/hooks/sources", cloud.hooks],
    ["/functions", cloud.functions],
    ...Object.entries(cloud.sources ?? {}).map(([name, value]): [string, unknown] => [`/schema/migrations/${name}/sources`, value]),
    ...Object.entries(cloud.functionSources ?? {}).map(([name, value]): [string, unknown] => [`/functions/${name}/source?version=live`, value]),
  ]
  const ask: AskProject = async (subpath) => {
    asked.push(subpath)
    const found = answers.find(([path]) => path === subpath)
    if (found === undefined || found[1] === undefined) throw new TargetApiError("not found", 404)
    return found[1]
  }
  return { ask, asked }
}

const fullCloud = (): Cloud => ({
  lastPush: { via: "mcp", migration: "m7", sources: [{ path: "schema/index.ts", sha256: "x" }] },
  sources: { m7: { name: "m7", schema_sources_base64: snapshot({ "schema/index.ts": "export type A = 1\n" }), schema_sources_manifest: manifest } },
  hooks: { handlers: [{ name: "moderate-post", source: "export default () => 1\n" }, { name: "multi", source: "s", files: { "index.ts": "i\n", "util.ts": "u\n" } }] },
  functions: [
    { name: "hello", lastDeployedVia: "mcp" },
    { name: "mine", lastDeployedVia: "cli" },
    { name: "older" },
  ],
  functionSources: { hello: { name: "hello", entrypoint: "hello/index.ts", source: "main\n", files: { "index.ts": "main\n", "lib/x.ts": "x\n" }, version: 3 } },
})

describe("what pull --deployed fetches", () => {
  it("takes the last push's sources, the hook handlers and only the functions the MCP deployed", async () => {
    const cloud = fakeCloud(fullCloud())
    const files = await filesToPull(cloud.ask, roots)
    expect(files.map((file) => [file.source, file.absolute.slice(dir.length + 1).replace(/\\/g, "/")])).toEqual([
      ["schema", "schema/index.ts"],
      ["hook", "hooks/moderate-post/index.ts"],
      ["hook", "hooks/multi/index.ts"],
      ["hook", "hooks/multi/util.ts"],
      ["function", "functions/hello/index.ts"],
      ["function", "functions/hello/lib/x.ts"],
    ])
    expect(cloud.asked).toContain("/functions/hello/source?version=live")
    expect(cloud.asked.some((path) => path.includes("mine") || path.includes("older"))).toBe(false)
  })

  it("carries on without what this Cloud does not have: no last push, no hook route", async () => {
    const files = await filesToPull(fakeCloud({ functions: [] }).ask, roots)
    expect(files).toEqual([])
  })

  it("refuses a function or hook name that would write outside its folder", async () => {
    const cloud = fakeCloud({ hooks: { handlers: [{ name: "../evil", source: "x" }] }, functions: [] })
    await expect(filesToPull(cloud.ask, roots)).rejects.toThrow(/not a valid function name/)
    const escaping = fakeCloud({ functions: [{ name: "ok", lastDeployedVia: "mcp" }], functionSources: { ok: { name: "ok", entrypoint: "ok/index.ts", source: "s", files: { "../../x.ts": "x" }, version: 1 } } })
    await expect(filesToPull(escaping.ask, roots)).rejects.toThrow(/outside/)
  })
})

describe("what pull --deployed writes", () => {
  it("writes every file, making the folders, and reports only those that changed", async () => {
    const files = await filesToPull(fakeCloud(fullCloud()).ask, roots)
    expect(writePulled(files)).toHaveLength(6)
    expect(readFileSync(join(dir, "functions", "hello", "lib", "x.ts"), "utf8")).toBe("x\n")
    expect(readFileSync(join(dir, "schema", "index.ts"), "utf8")).toBe("export type A = 1\n")
    expect(writePulled(files)).toEqual([])
  })

  it("lists the files that exist with other content, so the pull can refuse before writing anything", async () => {
    mkdirSync(join(dir, "schema"), { recursive: true })
    writeFileSync(join(dir, "schema", "index.ts"), "my local edit\n")
    const files = await filesToPull(fakeCloud(fullCloud()).ask, roots)
    const differ = filesThatDiffer(files)
    expect(differ.map((file) => file.source)).toEqual(["schema"])
    expect(differingMessage(differ, dir)).toContain("schema")
    expect(differingMessage(differ, dir)).toContain("--force")
    expect(existsSync(join(dir, "hooks"))).toBe(false)
  })
})

describe("the 404 check", () => {
  it("is true only for a TargetApiError with status 404", () => {
    expect(isNotFound(new TargetApiError("x", 404))).toBe(true)
    expect(isNotFound(new TargetApiError("x", 500))).toBe(false)
    expect(isNotFound(new Error("404"))).toBe(false)
  })
})

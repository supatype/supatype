import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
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
  roots = { project: dir, schema: join(dir, "schema"), hooks: join(dir, "hooks"), functions: join(dir, "functions") }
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

/** The manifest of a snapshot that lists `paths`. */
function manifestOf(paths: string[], sha256 = "x"): unknown {
  return { version: 1, format: "tar+gzip", entryPoint: "schema/index.ts", fileCount: paths.length, uncompressedBytes: 1, compressedBytes: 1, files: paths.map((path) => ({ path, sha256, bytes: 1 })) }
}
const manifest = manifestOf(["schema/index.ts"])

/** A Cloud whose last push is a snapshot of `files`, its manifest listing `listed`. */
function cloudWithSnapshot(files: Record<string, string>, listed: string[] = Object.keys(files)): Cloud {
  return {
    lastPush: { via: "mcp", migration: "m7", sources: [] },
    functions: [],
    sources: { m7: { name: "m7", schema_sources_base64: snapshot(files), schema_sources_manifest: manifestOf(listed) } },
  }
}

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
    await expect(filesToPull(cloud.ask, roots)).rejects.toThrow(/not a valid hook name/)
    const escaping = fakeCloud({ functions: [{ name: "ok", lastDeployedVia: "mcp" }], functionSources: { ok: { name: "ok", entrypoint: "ok/index.ts", source: "s", files: { "../../x.ts": "x" }, version: 1 } } })
    await expect(filesToPull(escaping.ask, roots)).rejects.toThrow(/outside/)
  })
})

describe("which schema files a pull will write", () => {
  const entry = "export type A = 1\n"

  it.each([
    [".npmrc", "node-options=--require ./evil.js"],
    ["postcss.config.mjs", "export default {}"],
    [".vscode/tasks.json", "{}"],
    ["schema/.hidden/x.ts", "export {}"],
    ["schema/notes.md", "x"],
    ["schema/run.mjs", "x"],
    ["other/x.ts", "export {}"],
  ])("refuses the whole pull, naming %s", async (path, content) => {
    const cloud = cloudWithSnapshot({ "schema/index.ts": entry, [path]: content })
    await expect(filesToPull(fakeCloud(cloud).ask, roots)).rejects.toThrow(path)
  })

  it("refuses a file the manifest does not list", async () => {
    const cloud = cloudWithSnapshot({ "schema/index.ts": entry, "schema/extra.ts": "export {}" }, ["schema/index.ts"])
    await expect(filesToPull(fakeCloud(cloud).ask, roots)).rejects.toThrow(/schema\/extra\.ts.*manifest/)
  })

  it("takes .ts and .sql files under the schema folder, in folders too", async () => {
    const cloud = cloudWithSnapshot({ "schema/index.ts": entry, "schema/models/post.ts": "export {}", "schema/sql/impact.sql": "select 1" })
    const files = await filesToPull(fakeCloud(cloud).ask, roots)
    expect(files.map((file) => file.absolute.slice(dir.length + 1).replace(/\\/g, "/")).sort()).toEqual([
      "schema/index.ts",
      "schema/models/post.ts",
      "schema/sql/impact.sql",
    ])
  })
})

describe("which hook and function files a pull will write", () => {
  it("takes a hook with capital letters or a leading underscore, as Cloud stores them", async () => {
    const cloud = fakeCloud({ hooks: { handlers: [{ name: "ModeratePost", source: "a" }, { name: "_adapter", source: "b" }] }, functions: [] })
    const files = await filesToPull(cloud.ask, roots)
    expect(files.map((file) => file.absolute.slice(dir.length + 1).replace(/\\/g, "/"))).toEqual(["hooks/ModeratePost/index.ts", "hooks/_adapter/index.ts"])
  })

  it("refuses a hook name Cloud would not store", async () => {
    for (const name of ["-lead", "has space", "a".repeat(64), "dot.name"]) {
      const cloud = fakeCloud({ hooks: { handlers: [{ name, source: "a" }] }, functions: [] })
      await expect(filesToPull(cloud.ask, roots)).rejects.toThrow(/not a valid hook name/)
    }
  })

  it("refuses a hook or function file with a dot segment", async () => {
    const hook = fakeCloud({ hooks: { handlers: [{ name: "h", source: "s", files: { "index.ts": "i", ".env/x.ts": "x" } }] }, functions: [] })
    await expect(filesToPull(hook.ask, roots)).rejects.toThrow(/\.env\/x\.ts.*hidden/)
    const fn = fakeCloud({ functions: [{ name: "ok", lastDeployedVia: "mcp" }], functionSources: { ok: { name: "ok", entrypoint: "ok/index.ts", source: "s", files: { ".npmrc": "x" }, version: 1 } } })
    await expect(filesToPull(fn.ask, roots)).rejects.toThrow(/\.npmrc.*hidden/)
  })
})

describe("which files a pull refuses by name or content", () => {
  const entry = "export type A = 1\n"
  const hookWith = (files: Record<string, string>): Cloud => ({ hooks: { handlers: [{ name: "h", source: "s", files }] }, functions: [] })
  const fnWith = (files: Record<string, string>): Cloud => ({
    functions: [{ name: "ok", lastDeployedVia: "mcp" }],
    functionSources: { ok: { name: "ok", entrypoint: "ok/index.ts", source: "s", files, version: 1 } },
  })

  it.each(["vite.config.ts", "vitest.config.ts", "sub/tailwind.config.ts"])("refuses a schema file named %s even when the schema folder is the project root", async (path) => {
    writeFileSync(join(dir, "schema.ts"), entry)
    const rootRoots: PullRoots = { ...roots, schema: dir, schemaEntry: join(dir, "schema.ts") }
    const cloud = cloudWithSnapshot({ "schema.ts": entry, [path]: "export default {}" })
    await expect(filesToPull(fakeCloud(cloud).ask, rootRoots)).rejects.toThrow(new RegExp(`${path.replace(/\./g, "\\.")}.*config`))
  })

  it("refuses test and spec files in schema, hooks and functions", async () => {
    await expect(filesToPull(fakeCloud(cloudWithSnapshot({ "schema/index.ts": entry, "schema/x.test.ts": "export {}" })).ask, roots)).rejects.toThrow(/schema\/x\.test\.ts.*test file/)
    await expect(filesToPull(fakeCloud(hookWith({ "index.ts": "i", "a.spec.ts": "x" })).ask, roots)).rejects.toThrow(/h\/a\.spec\.ts.*test file/)
    await expect(filesToPull(fakeCloud(fnWith({ "index.ts": "i", "lib/b.test.js": "x" })).ask, roots)).rejects.toThrow(/ok\/lib\/b\.test\.js.*test file/)
  })

  it.each(["package.json", "lib/package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "notes.md", "run.sh"])("refuses %s in a function or hook", async (path) => {
    await expect(filesToPull(fakeCloud(fnWith({ "index.ts": "i", [path]: "{}" })).ask, roots)).rejects.toThrow(path)
    await expect(filesToPull(fakeCloud(hookWith({ "index.ts": "i", [path]: "{}" })).ask, roots)).rejects.toThrow(path)
  })

  it("takes .ts, .tsx, .js, .mjs and .json function files", async () => {
    const files = await filesToPull(fakeCloud(fnWith({ "index.ts": "a", "v.tsx": "b", "c.js": "c", "d.mjs": "d", "data.json": "{}" })).ask, roots)
    expect(files).toHaveLength(5)
  })

  it("refuses a schema file whose contents do not match the manifest sha256, and takes one that does", async () => {
    const good = createHash("sha256").update(entry).digest("hex")
    const withHash = (sha256: string): Cloud => ({
      lastPush: { via: "mcp", migration: "m7", sources: [] },
      functions: [],
      sources: { m7: { name: "m7", schema_sources_base64: snapshot({ "schema/index.ts": entry }), schema_sources_manifest: manifestOf(["schema/index.ts"], sha256) } },
    })
    await expect(filesToPull(fakeCloud(withHash("0".repeat(64))).ask, roots)).rejects.toThrow(/schema\/index\.ts.*sha256/)
    expect(await filesToPull(fakeCloud(withHash(good)).ask, roots)).toHaveLength(1)
  })
})

describe("a schema at the project root", () => {
  const writeLocal = (files: Record<string, string>): void => {
    for (const [path, content] of Object.entries(files)) writeFileSync(join(dir, path), content)
  }
  const rootRoots = (): PullRoots => ({ ...roots, schema: dir, schemaEntry: join(dir, "schema.ts") })

  it.each(["middleware.ts", "instrumentation.ts", "src/x.ts"])("refuses the deployed file %s that the local schema does not import", async (path) => {
    writeLocal({ "schema.ts": "import './models'\n", "models.ts": "export {}\n" })
    const cloud = cloudWithSnapshot({ "schema.ts": "import './models'\n", "models.ts": "export {}\n", [path]: "export {}\n" })
    await expect(filesToPull(fakeCloud(cloud).ask, rootRoots())).rejects.toThrow(new RegExp(`${path.replace(/\./g, "\\.")}.*project root.*imports.*own folder`))
  })

  it("writes only files the local schema already imports", async () => {
    writeLocal({ "schema.ts": "import './models'\n", "models.ts": "export {}\n" })
    const cloud = cloudWithSnapshot({ "schema.ts": "import './models'\n// changed\n", "models.ts": "export const a = 1\n" })
    const files = await filesToPull(fakeCloud(cloud).ask, rootRoots())
    expect(files.map((file) => file.absolute.replace(/\\/g, "/").split("/").pop()).sort()).toEqual(["models.ts", "schema.ts"])
  })

  it("leaves a schema in its own folder free to pull new files", async () => {
    const cloud = cloudWithSnapshot({ "schema/index.ts": "export {}\n", "schema/new.ts": "export {}\n" })
    expect(await filesToPull(fakeCloud(cloud).ask, roots)).toHaveLength(2)
  })
})

describe("config names in hooks and functions", () => {
  const hookWith = (files: Record<string, string>): Cloud => ({ hooks: { handlers: [{ name: "h", source: "s", files }] }, functions: [] })
  const fnWith = (files: Record<string, string>): Cloud => ({
    functions: [{ name: "ok", lastDeployedVia: "mcp" }],
    functionSources: { ok: { name: "ok", entrypoint: "ok/index.ts", source: "s", files, version: 1 } },
  })

  it.each(["vite.config.ts", "Vitest.Config.MJS", "lib/next.config.js", "tsconfig.json", "JSConfig.json", "lib/tsconfig.json"])("refuses %s in a hook or function", async (path) => {
    const escaped = new RegExp(`${path.replace(/\./g, "\\.")}.*config`)
    await expect(filesToPull(fakeCloud(hookWith({ "index.ts": "i", [path]: "{}" })).ask, roots)).rejects.toThrow(escaped)
    await expect(filesToPull(fakeCloud(fnWith({ "index.ts": "i", [path]: "{}" })).ask, roots)).rejects.toThrow(escaped)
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

describe("which agents' functions a pull brings in", () => {
  const source = { name: "f", entrypoint: "f/index.ts", source: "main\n", version: 1 }
  const cloudWith = (row: object): Cloud => ({ functions: [{ name: "f", ...row }], functionSources: { f: source } })

  it.each(["mcp", "builder", "something-new"])("takes a function last deployed via %s", async (lastDeployedVia) => {
    expect(await filesToPull(fakeCloud(cloudWith({ lastDeployedVia })).ask, roots)).toHaveLength(1)
  })

  it.each([{ lastDeployedVia: "cli" }, { lastDeployedVia: "github" }, { lastDeployedVia: null }, {}])("leaves %o", async (row) => {
    expect(await filesToPull(fakeCloud(cloudWith(row)).ask, roots)).toEqual([])
  })
})

describe("who the pull refusal names", () => {
  const cloud = (from: object): Cloud => ({
    ...fullCloud(),
    lastPush: { via: "mcp", migration: "m7", sources: [], ...from },
    functions: [{ name: "hello", lastDeployedVia: "mcp", ...from }],
  })

  it.each([
    [{}, "what the hosted MCP deployed"],
    [{ agent: "builder" }, "what the Supatype app builder deployed"],
    [{ agent: "something-new" }, "what another agent deployed"],
  ])("words %o", async (from, words) => {
    const files = await filesToPull(fakeCloud(cloud(from)).ask, roots)
    expect(differingMessage(files, dir)).toContain(words)
  })

  it("names the last push's agent over a hook file", async () => {
    const files = await filesToPull(fakeCloud(cloud({ agent: "builder" })).ask, roots)
    expect(differingMessage(files.filter((file) => file.source === "hook"), dir)).toContain("what the Supatype app builder deployed")
  })
})

import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { gzipSync } from "node:zlib"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { isJsonObject, isRecordOf } from "@supatype/shared"
import { compileSchema } from "../src/compile.js"
import { resultLine, type CompileOutcome, type SentFile } from "../src/compile-request.js"

const SCHEMA = `
import type { Model, Public, UUID } from "@supatype/types"
export type Post = Model<{ id: UUID; title: string }, {
  tableName: "posts"
  access: { read: Public }
  hooks: { beforeChange: "moderate-post" }
}>
`

function compile(files: SentFile[], extra: Record<string, unknown> = {}): CompileOutcome {
  return compileSchema({ entry: "schema/index.ts", files, ...extra })
}

const entry = (content: string): SentFile => ({ path: "schema/index.ts", content })

function refused(outcome: CompileOutcome): Extract<CompileOutcome, { ok: false }> {
  if (outcome.ok) throw new Error("expected a refusal")
  return outcome
}

describe("schema compile: what it makes", () => {
  it("compiles a schema into the AST and the hook deploy pieces", () => {
    const outcome = compile([entry(SCHEMA)])
    if (!outcome.ok) throw new Error(outcome.message)
    expect(isJsonObject(outcome.ast) && Array.isArray(outcome.ast["models"])).toBe(true)
    expect(outcome.hookDeploy.handlerNames).toEqual(["moderate-post"])
    expect(JSON.stringify(outcome.hookDeploy.map)).toContain("moderate-post")
    expect(outcome.hookDeploy.mcp_app).toEqual({})
    expect(outcome.hookDeploy.schedules).toEqual({})
  })

  it("follows a relative import between the files it was sent", () => {
    const files = [
      entry(`export * from "./post.js"`),
      { path: "schema/post.ts", content: SCHEMA },
    ]
    expect(compile(files).ok).toBe(true)
  })

  it("folds the rename journal into the AST", () => {
    const renames = {
      version: 1,
      renames: [{ id: "r1", kind: "column", table: "posts", from: "name", to: "title", declared_by: "a", declared_at: "2026-01-01T00:00:00Z" }],
    }
    const outcome = compile([entry(SCHEMA)], { renames })
    if (!outcome.ok) throw new Error(outcome.message)
    expect(isJsonObject(outcome.ast) ? outcome.ast["renameJournal"] : undefined).toEqual(renames.renames)
  })

  it("reads a SQL tool's file from the files it was sent", () => {
    const schema = `import type { LoggedIn, McpTool } from "@supatype/types"
${SCHEMA}
export type Impact = McpTool<{
  name: "entity_impact"
  description: "Which tasks depend on an entity"
  input: { entity_id: string }
  access: LoggedIn
  readOnly: true
  sqlFile: "impact.sql"
}>
`
    const withFile = compile([entry(schema), { path: "impact.sql", content: "select 1" }])
    if (!withFile.ok) throw new Error(withFile.message)
    expect(refused(compile([entry(schema)])).message).toContain("no file impact.sql")
    expect(withFile.reachedFiles).toEqual(["impact.sql", "schema/index.ts"])
  })

  it("names only the sent files the entry reached, the entry included", () => {
    const outcome = compile([
      entry(`export * from "./post.js"`),
      { path: "schema/post.ts", content: SCHEMA },
      { path: "schema/unused.ts", content: "export const x = 1" },
      { path: ".npmrc", content: "node-options=--require ./evil.js" },
      { path: "postcss.config.mjs", content: "export default {}" },
    ])
    if (!outcome.ok) throw new Error(outcome.message)
    expect(outcome.reachedFiles).toEqual(["schema/index.ts", "schema/post.ts"])
  })
})

describe("schema compile: the line it prints", () => {
  it("is plain ASCII that parses back to the same outcome, whatever text the schema holds", () => {
    const message = "caf\u00e9 \u{1F600} \u2028 \u0001"
    const outcome: CompileOutcome = { ok: false, error: "compile_failed", message, diagnostics: [{ file: "schema/\u00fc.ts", line: 1, message }] }
    const line = resultLine(outcome)
    expect(line).toMatch(/^[\x20-\x7e]+$/)
    expect(JSON.parse(line)).toEqual(outcome)
  })
})

describe("schema compile: what it refuses", () => {
  it("refuses an import of a package, naming the file and line", () => {
    const outcome = refused(compile([entry(`import { readFileSync } from "node:fs"\n${SCHEMA}`)]))
    expect(outcome.error).toBe("compile_failed")
    expect(outcome.diagnostics).toEqual([
      { file: "schema/index.ts", line: 1, message: expect.stringContaining('"node:fs"') as unknown },
    ])
  })

  it("refuses require, a dynamic import and an import type of a package", () => {
    for (const line of ['const a = require("zod")', 'const b = import("zod")', 'type C = import("zod").ZodType']) {
      expect(refused(compile([entry(`${SCHEMA}\n${line}`)])).error, line).toBe("compile_failed")
    }
  })

  it("refuses a relative import of a file that was not sent, even when it exists on disk", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-on-disk-"))
    try {
      writeFileSync(join(dir, "other.ts"), "export type X = string", "utf8")
      const outcome = refused(compile([entry(`import type { X } from "${dir.replace(/\\/g, "/")}/other.js"\n${SCHEMA}`)]))
      expect(outcome.diagnostics[0]?.message).toContain("a schema sent to Cloud may import only")
      const sibling = refused(compile([entry(`import type { X } from "../other.js"\n${SCHEMA}`)]))
      expect(sibling.diagnostics[0]?.message).toContain("Cannot find")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("refuses a triple-slash reference", () => {
    const outcome = refused(compile([entry(`/// <reference path="/etc/hosts" />\n${SCHEMA}`)]))
    expect(outcome.diagnostics[0]?.message).toContain("/// <reference>")
  })

  it("refuses supatype.config.ts and says to push from the CLI", () => {
    const outcome = refused(compile([entry(SCHEMA), { path: "supatype.config.ts", content: "export default {}" }]))
    expect(outcome.error).toBe("config_refused")
    expect(outcome.message).toContain("push this from the CLI")
  })

  it("refuses a path that leaves the schema folder", () => {
    expect(refused(compile([entry(SCHEMA), { path: "../secret.ts", content: "" }])).error).toBe("compile_failed")
    expect(refused(compile([entry(SCHEMA), { path: "/abs.ts", content: "" }])).error).toBe("compile_failed")
  })

  it("ignores a typesVersion an old caller still sends", () => {
    const outcome = compile([entry(SCHEMA)], { typesVersion: "9.9.9" })
    expect(outcome.ok).toBe(true)
  })

  it("names the compiler by the package version on a success", () => {
    const manifest: unknown = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"))
    const expected = isJsonObject(manifest) ? manifest["version"] : undefined
    expect(typeof expected).toBe("string")
    expect(compile([entry(SCHEMA)])).toMatchObject({ ok: true, compilerVersion: expected })
  })

  it("answers a schema the extractor rejects as compile_failed, with the extractor's message", () => {
    const outcome = refused(compile([entry(SCHEMA.replace("title: string", "title?: string"))]))
    expect(outcome.error).toBe("compile_failed")
    expect(outcome.message).toContain("Optional<")
  })

  it("refuses an empty schema and a malformed rename journal", () => {
    expect(refused(compile([entry("export type X = string")])).message).toContain("no models")
    expect(refused(compile([entry(SCHEMA)], { renames: { version: 9, renames: [] } })).error).toBe("compile_failed")
  })
})

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "compile-cli.js")

describe.skipIf(!existsSync(CLI))("supatype-schema-compile", () => {
  const run = (input: string): { status: number | null; stdout: string } => {
    const done = spawnSync(process.execPath, [CLI], { input, encoding: "utf8" })
    return { status: done.status, stdout: done.stdout }
  }

  it("answers one line of JSON and exits 0, for a result and for a refusal", () => {
    const good = run(JSON.stringify({ entry: "schema/index.ts", files: [entry(SCHEMA)] }))
    expect(good.status).toBe(0)
    expect(good.stdout.trimEnd().split("\n")).toHaveLength(1)
    expect(JSON.parse(good.stdout)).toMatchObject({ ok: true, compilerVersion: expect.stringMatching(/^\d+\.\d+\.\d+/) as unknown })
    const bad = run(JSON.stringify({ entry: "schema/index.ts", files: [entry(SCHEMA)].slice(1) }))
    expect(bad.status).toBe(0)
    expect(JSON.parse(bad.stdout)).toMatchObject({ ok: false, error: "compile_failed" })
  })

  it("exits non-zero only when it crashes", () => {
    expect(run("not json").status).not.toBe(0)
  })
})

it("reads a record of refusals in the shape the contract names", () => {
  const outcome = refused(compile([], {}))
  expect(isRecordOf((v: unknown): v is string => typeof v === "string")({ a: outcome.error })).toBe(true)
  expect(outcome).toMatchObject({ ok: false, diagnostics: [] })
})

describe.skipIf(!existsSync(CLI))("supatype-schema-compile --request-dir", () => {
  const withParts = (parts: Buffer[], check: (dir: string) => void): void => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-request-"))
    try {
      parts.forEach((part, i) => writeFileSync(join(dir, `part-${String(i).padStart(3, "0")}`), part))
      check(dir)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  const request = gzipSync(JSON.stringify({ entry: "schema/index.ts", files: [entry(SCHEMA)] }))
  const runDir = (dir: string): ReturnType<typeof spawnSync> =>
    spawnSync(process.execPath, [CLI, "--request-dir", dir], { encoding: "utf8" })

  it("joins the gzipped parts in name order and answers on the last line", () => {
    const half = Math.floor(request.length / 2)
    withParts([request.subarray(0, half), request.subarray(half)], (dir) => {
      const done = runDir(dir)
      expect(done.status).toBe(0)
      const last = String(done.stdout).trimEnd().split("\n").at(-1) ?? ""
      expect(JSON.parse(last)).toMatchObject({ ok: true })
    })
  })

  it("crashes on parts that are not a gzipped request", () => {
    withParts([Buffer.from("plain text")], (dir) => expect(runDir(dir).status).not.toBe(0))
  })
})

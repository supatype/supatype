import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  DEFAULT_HOOK_TIMEOUT_MS,
  declaredHooks,
  declaredValidators,
  manifestHooks,
  manifestValidators,
  syncManifestHooks,
  hooksReport,
  validateModelHooks,
  writeHooksModule,
} from "../src/model-hooks.js"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"
import { isJsonObject, isRecordOf } from "@supatype/shared"
import { expectShape, parseJsonAs } from "./support/json.js"

const CONFIG: SupatypeProjectConfig = { project: { name: "t" }, database: { provider: "docker" }, server: { mode: "dev" }, app: { mode: "none" } }

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function project(schema: string): { dir: string; ast: ReturnType<typeof extractSchemaAstFromTypes> } {
  const dir = mkdtempSync(join(tmpdir(), "supatype-hooks-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(schemaPath, schema, "utf8")
  return { dir, ast: extractSchemaAstFromTypes(schemaPath, dir) }
}

/** A Post model with the given `hooks`. */
function hooksSchema(hooks: string): string {
  return `
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID; title: string }, { tableName: "posts"; hooks: ${hooks} }>
`
}

/** A function the worker would discover: a directory with an index.ts. */
function addFunction(dir: string, name: string): void {
  mkdirSync(join(dir, "functions", name), { recursive: true })
  writeFileSync(join(dir, "functions", name, "index.ts"), "export default () => new Response()", "utf8")
}

describe("model hooks: declaration", () => {
  it("extracts both the shorthand and the options form", () => {
    const { ast } = project(`
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID; title: string }, {
  tableName: "posts"
  hooks: {
    beforeChange: "moderate-post"
    afterChange: { function: "index-post"; timeout: 5000; onUnavailable: "log" }
  }
}>
`)
    expect(declaredHooks(ast)).toEqual([
      { model: "Post", event: "afterChange", function: "index-post" },
      { model: "Post", event: "beforeChange", function: "moderate-post" },
    ])

    expect(ast?.models[0]?.annotations.platform.hooks).toEqual({
      beforeChange: { function: "moderate-post" },
      afterChange: { function: "index-post", timeout: 5000, onUnavailable: "log" },
    })
  })

  it("carries an after-hook's rows per call to the manifest, and leaves it out when unset", () => {
    const { ast } = project(hooksSchema('{ afterChange: { function: "index-post"; rowsPerCall: 250 }; afterDelete: "purge" }'))
    expect(manifestHooks(ast)["posts"]).toEqual({
      afterChange: { function: "index-post", timeout: DEFAULT_HOOK_TIMEOUT_MS, onUnavailable: "log", rowsPerCall: 250 },
      afterDelete: { function: "purge", timeout: DEFAULT_HOOK_TIMEOUT_MS, onUnavailable: "log" },
    })
    for (const limit of [1, 1000]) {
      const edge = project(hooksSchema(`{ afterChange: { function: "index-post"; rowsPerCall: ${limit} } }`))
      expect(manifestHooks(edge.ast)["posts"]?.["afterChange"]?.rowsPerCall).toBe(limit)
    }
  })

  it.each(["1001", "0", "-5", "2.5", "number", '"250"'])("refuses %s rows per call, naming the model, the hook and the range", (value) => {
    expect(() => project(hooksSchema(`{ afterChange: { function: "index-post"; rowsPerCall: ${value} } }`))).toThrow(
      /Model "Post": `hooks\.afterChange\.rowsPerCall` must be a whole number from 1 to 1000/,
    )
  })

  it("refuses rows per call where a save is never split", () => {
    expect(() => project(hooksSchema('{ beforeChange: { function: "check"; rowsPerCall: 50 } }'))).toThrow(
      /Model "Post": `hooks\.beforeChange\.rowsPerCall` has no meaning/,
    )
  })

  it("writes waitForLargeSaves to the manifest only when it is false", () => {
    const { ast } = project(
      hooksSchema(
        '{ afterChange: { function: "index-post"; waitForLargeSaves: false }; afterDelete: { function: "purge"; waitForLargeSaves: true } }',
      ),
    )
    expect(manifestHooks(ast)["posts"]).toStrictEqual({
      afterChange: { function: "index-post", timeout: DEFAULT_HOOK_TIMEOUT_MS, onUnavailable: "log", waitForLargeSaves: false },
      afterDelete: { function: "purge", timeout: DEFAULT_HOOK_TIMEOUT_MS, onUnavailable: "log" },
    })
  })

  it.each(["boolean", '"false"', "0"])("refuses %s for waitForLargeSaves, naming the model and the hook", (value) => {
    expect(() => project(hooksSchema(`{ afterChange: { function: "index-post"; waitForLargeSaves: ${value} } }`))).toThrow(
      /Model "Post": `hooks\.afterChange\.waitForLargeSaves` must be true or false/,
    )
  })

  it.each(["true", "false"])("refuses waitForLargeSaves: %s on a before-hook", (value) => {
    expect(() => project(hooksSchema(`{ beforeChange: { function: "check"; waitForLargeSaves: ${value} } }`))).toThrow(
      /Model "Post": `hooks\.beforeChange\.waitForLargeSaves` has no meaning/,
    )
  })

  it("carries no hooks annotation when a model declares none", () => {
    const { ast } = project(`
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, { tableName: "posts" }>
`)
    expect(ast?.models[0]).toBeDefined()
    expect(ast?.models[0]?.annotations.platform.hooks).toBeUndefined()
    expect(declaredHooks(ast)).toEqual([])
  })

  it("ignores an event name that is not a lifecycle hook", () => {
    // `beforeRead` was dropped from the design. Extracting it would put a hook in the manifest that
    // the server has no point at which to call, which reads as "declared and silently ignored".
    const { ast } = project(`
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, {
  tableName: "posts"
  hooks: { beforeRead: "nope"; beforeChange: "yes" }
}>
`)
    expect(declaredHooks(ast).map((h) => h.event)).toEqual(["beforeChange"])
  })
})

describe("model hooks: push-time validation", () => {
  const schema = `
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, {
  tableName: "posts"
  hooks: { beforeChange: "moderate-post" }
}>
`

  it("passes when the named function exists", () => {
    const { dir, ast } = project(schema)
    addFunction(dir, "moderate-post")
    expect(validateModelHooks(ast, join(dir, "functions"), dir)).toEqual([])
  })

  it("reports the hook, the path searched, and what is available", () => {
    // The failure this prevents: a typo'd name extracts cleanly, reaches the manifest, never fires,
    // and the write it was meant to validate succeeds looking perfectly normal.
    const { dir, ast } = project(schema)
    addFunction(dir, "moderate-posts") // note the plural
    const problems = validateModelHooks(ast, join(dir, "functions"), dir)

    expect(problems.join("\n")).toContain("Post.beforeChange")
    expect(problems.join("\n")).toContain('"moderate-post"')
    expect(problems.join("\n")).toContain("moderate-posts")
  })

  it("says how to create one when the hooks directory is empty", () => {
    const { dir, ast } = project(schema)
    mkdirSync(join(dir, "hooks"), { recursive: true })
    expect(validateModelHooks(ast, join(dir, "hooks"), dir).join("\n")).toContain(
      "supatype hooks new",
    )
  })

  it("does not require a functions directory when no hooks are declared", () => {
    const { dir, ast } = project(`
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, { tableName: "posts" }>
`)
    expect(validateModelHooks(ast, join(dir, "functions"), dir)).toEqual([])
  })

  it("ignores a file and an underscore directory when listing functions", () => {
    // Matches how the worker discovers handlers: `_shared` is shared code, not a function.
    const { dir, ast } = project(schema)
    mkdirSync(join(dir, "functions", "_shared"), { recursive: true })
    writeFileSync(join(dir, "functions", "_shared", "index.ts"), "export const x = 1", "utf8")
    writeFileSync(join(dir, "functions", "readme.md"), "notes", "utf8")

    const problems = validateModelHooks(ast, join(dir, "functions"), dir).join("\n")
    expect(problems).toContain("No hooks found")
    expect(problems).not.toContain("_shared")
  })
})

describe("model hooks: manifest map", () => {
  const schema = `
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, {
  tableName: "posts"
  hooks: { beforeChange: "moderate-post"; afterChange: { function: "index-post"; timeout: 9000 } }
}>
`

  it("keys by table name and fills the safe default per phase", () => {
    const { ast } = project(schema)
    // Keyed by table, not model: the server matches a request path.
    expect(manifestHooks(ast)).toEqual({
      posts: {
        beforeChange: {
          function: "moderate-post",
          timeout: DEFAULT_HOOK_TIMEOUT_MS,
          // Unreachable before a write must not let the write through...
          onUnavailable: "reject",
        },
        afterChange: {
          function: "index-post",
          timeout: 9000,
          // ...but after one there is nothing left to fail.
          onUnavailable: "log",
        },
      },
    })
  })

  it("merges into an existing manifest and leaves its other keys alone", () => {
    const { dir, ast } = project(schema)
    mkdirSync(join(dir, ".supatype"), { recursive: true })
    writeFileSync(
      join(dir, ".supatype", "manifest.json"),
      JSON.stringify({ schema: "tenant_7", functions_enabled: true }),
      "utf8",
    )

    expect(syncManifestHooks(dir, ast, CONFIG)).toBe(true)
    const manifest = parseJsonAs(readFileSync(join(dir, ".supatype", "manifest.json"), "utf8"), isJsonObject)
    expect(manifest["schema"]).toBe("tenant_7")
    expect(manifest["functions_enabled"]).toBe(true)
    expect(Object.keys(expectShape(manifest["hooks"], isJsonObject))).toEqual(["posts"])
  })

  it("writes each hooked table's columns and key as a map of its own, beside the hook map", () => {
    // Inside a `hooks` table entry these would read as hook events to a released server, which then
    // refuses the whole manifest.
    const { dir, ast } = project(`
import type { LoggedIn, Model, Public, Role, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID; secretNote: string }, {
  tableName: "posts"
  access: { read: Public; create: LoggedIn; fields: { secretNote: { read: Role<"admin"> } } }
  hooks: { afterChange: { function: "index-post"; columns: "all" } }
}>
`)
    mkdirSync(join(dir, ".supatype"), { recursive: true })
    writeFileSync(join(dir, ".supatype", "manifest.json"), JSON.stringify({ functions_enabled: true }), "utf8")

    expect(syncManifestHooks(dir, ast, CONFIG)).toBe(true)
    const manifest = parseJsonAs(readFileSync(join(dir, ".supatype", "manifest.json"), "utf8"), isJsonObject)
    expect(Object.keys(expectShape(manifest["hooks"], isRecordOf(isJsonObject))["posts"] ?? {})).toEqual(["afterChange"])
    expect(manifest["tables"]).toEqual({
      posts: {
        restrictedColumns: ["secretNote"],
        primaryKey: ["id"],
        columns: { afterChange: "all", afterDelete: "safe" },
      },
    })
  })

  it("writes the project's compiled integrations to the manifest, and removes them when the last one goes", () => {
    const { dir, ast } = project(schema)
    mkdirSync(join(dir, ".supatype"), { recursive: true })
    writeFileSync(join(dir, ".supatype", "manifest.json"), JSON.stringify({ functions_enabled: true }), "utf8")
    mkdirSync(join(dir, "integrations", "acme"), { recursive: true })
    const definition = `export default { name: "acme", events: { signature: { style: "hmac-base64", header: "x-sig", secret: "env(ACME_SECRET)" }, id: { header: "x-id" }, topic: { header: "x-topic" } } }\n`
    writeFileSync(join(dir, "integrations", "acme", "index.ts"), definition, "utf8")

    expect(syncManifestHooks(dir, ast, CONFIG)).toBe(true)
    const written = parseJsonAs(readFileSync(join(dir, ".supatype", "manifest.json"), "utf8"), isJsonObject)
    expect(expectShape(written["integrations"], isJsonObject)).toMatchObject({ acme: { name: "acme", events: { signature: { secret: { env: ["ACME_SECRET"] } } } } })

    rmSync(join(dir, "integrations"), { recursive: true, force: true })
    expect(syncManifestHooks(dir, ast, CONFIG)).toBe(true)
    expect("integrations" in parseJsonAs(readFileSync(join(dir, ".supatype", "manifest.json"), "utf8"), isJsonObject)).toBe(false)
  })

  it("keeps the manifest's integrations when a definition cannot be read, rather than wiping them", () => {
    const { dir, ast } = project(schema)
    mkdirSync(join(dir, ".supatype"), { recursive: true })
    writeFileSync(join(dir, ".supatype", "manifest.json"), JSON.stringify({ functions_enabled: true, integrations: { acme: { name: "acme" } } }), "utf8")
    mkdirSync(join(dir, "integrations", "acme"), { recursive: true })
    writeFileSync(join(dir, "integrations", "acme", "index.ts"), "throw new Error('broken')\n", "utf8")

    syncManifestHooks(dir, ast, CONFIG)
    const written = parseJsonAs(readFileSync(join(dir, ".supatype", "manifest.json"), "utf8"), isJsonObject)
    expect(written["integrations"]).toEqual({ acme: { name: "acme" } })
  })

  it("never creates a manifest from scratch", () => {
    // A manifest carrying only hooks says nothing of functions, so the server keeps its start value,
    // off without a configured worker: the defect fixed one commit earlier, by another door.
    const { dir, ast } = project(schema)
    expect(syncManifestHooks(dir, ast, CONFIG)).toBe(false)
    expect(existsSync(join(dir, ".supatype", "manifest.json"))).toBe(false)
  })

  it("removes the hook map when the last hook goes away", () => {
    const { dir, ast } = project(`
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, { tableName: "posts" }>
`)
    mkdirSync(join(dir, ".supatype"), { recursive: true })
    writeFileSync(
      join(dir, ".supatype", "manifest.json"),
      JSON.stringify({ functions_enabled: true, hooks: { posts: { beforeChange: { function: "gone" } } } }),
      "utf8",
    )

    expect(syncManifestHooks(dir, ast, CONFIG)).toBe(true)
    const manifest = parseJsonAs(readFileSync(join(dir, ".supatype", "manifest.json"), "utf8"), isJsonObject)
    expect(manifest["hooks"]).toBeUndefined()
  })

  it("writes the validator map, which is what makes a validator run at all", () => {
    // The map was built and unit-tested for a release in which nothing wrote it to the manifest.
    // The server therefore had no validator to call, and a write that should have been refused was
    // accepted with a 201 and no error anywhere: the one failure this feature cannot have.
    const { dir, ast } = project(`
import type { JSON, Model, UUID } from "@supatype/types"

export type Post = Model<{
  id: UUID
  items: JSON<{ minutes: number }[]>
}, {
  tableName: "posts"
  validate: { items: "check-items" }
}>
`)
    mkdirSync(join(dir, ".supatype"), { recursive: true })
    writeFileSync(
      join(dir, ".supatype", "manifest.json"),
      JSON.stringify({ functions_enabled: true }),
      "utf8",
    )

    expect(syncManifestHooks(dir, ast, CONFIG)).toBe(true)
    const manifest = parseJsonAs(readFileSync(join(dir, ".supatype", "manifest.json"), "utf8"), isJsonObject)
    const validators = expectShape(manifest["validators"], isRecordOf(isJsonObject))
    expect(validators["posts"]?.["items"]).toMatchObject({
      function: "check-items",
      onUnavailable: "reject",
    })
  })

  it("removes the validator map when the last validator goes away", () => {
    const { dir, ast } = project(`
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, { tableName: "posts" }>
`)
    mkdirSync(join(dir, ".supatype"), { recursive: true })
    writeFileSync(
      join(dir, ".supatype", "manifest.json"),
      JSON.stringify({
        functions_enabled: true,
        validators: { posts: { items: { function: "gone" } } },
      }),
      "utf8",
    )

    expect(syncManifestHooks(dir, ast, CONFIG)).toBe(true)
    const manifest = parseJsonAs(readFileSync(join(dir, ".supatype", "manifest.json"), "utf8"), isJsonObject)
    expect(manifest["validators"]).toBeUndefined()
  })
})

describe("model hooks: generated module on disk", () => {
  it("removes a stale module when the last hook is deleted", () => {
    // Otherwise a typed module sits there claiming tables are hooked, and a handler importing it
    // keeps compiling while never running.
    const { dir, ast } = project(`
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, { tableName: "posts" }>
`)
    const functionsDir = join(dir, "functions")
    mkdirSync(join(functionsDir, "_supatype"), { recursive: true })
    writeFileSync(join(functionsDir, "_supatype", "hooks.ts"), "export type Stale = true", "utf8")

    expect(writeHooksModule(dir, functionsDir, ast)).toBeNull()
    expect(existsSync(join(functionsDir, "_supatype", "hooks.ts"))).toBe(false)
    // Round 7: the folder was left behind, empty. It goes with its last file.
    expect(existsSync(join(functionsDir, "_supatype"))).toBe(false)
  })

  it("leaves the folder when something else is in it", () => {
    const { dir, ast } = project(`
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, { tableName: "posts" }>
`)
    const hooksDir = join(dir, "hooks")
    mkdirSync(join(hooksDir, "_supatype"), { recursive: true })
    writeFileSync(join(hooksDir, "_supatype", "hooks.ts"), "export type Stale = true", "utf8")
    writeFileSync(join(hooksDir, "_supatype", "notes.md"), "mine", "utf8")

    expect(writeHooksModule(dir, hooksDir, ast)).toBeNull()
    expect(existsSync(join(hooksDir, "_supatype", "notes.md"))).toBe(true)
  })

  // Review of round 8, item C-1: `hooks new` wrote a table-less module for a handler no model names
  // yet, and the next push removed it, so the handler failed to load again. While any handler is
  // there the module is kept, without the tables no model hooks any more.
  it("keeps a table-less module while a hook handler is there, though no model names a hook", () => {
    const { dir, ast } = project(`
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, { tableName: "posts" }>
`)
    const hooksDir = join(dir, "hooks")
    mkdirSync(join(hooksDir, "tag-note"), { recursive: true })
    writeFileSync(join(hooksDir, "tag-note", "index.ts"), "export default () => ({})\n", "utf8")
    mkdirSync(join(hooksDir, "_supatype"), { recursive: true })
    writeFileSync(join(hooksDir, "_supatype", "hooks.ts"), "export type Stale = true", "utf8")

    expect(writeHooksModule(dir, hooksDir, ast)).toContain(join("hooks", "_supatype", "hooks.ts"))
    const module = readFileSync(join(hooksDir, "_supatype", "hooks.ts"), "utf8")
    expect(module).toMatch(/export function hook\b/)
    expect(module).not.toContain("Stale")
    expect(module).not.toContain(`"posts": {`)
  })

  it("writes the module beside the functions that import it", () => {
    const { dir, ast } = project(`
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, { tableName: "posts"; hooks: { beforeChange: "x" } }>
`)
    const functionsDir = join(dir, "functions")
    const written = writeHooksModule(dir, functionsDir, ast)
    expect(written).toContain(join("functions", "_supatype", "hooks.ts"))
    expect(readFileSync(join(functionsDir, "_supatype", "hooks.ts"), "utf8")).toContain("HookedTable")
  })

  // Release test 0.9.2 round 4, S-3: every push wrote the same bytes again, and a running dev saw
  // a new mtime as changed source and restarted the functions worker, dropping calls in flight.
  it("leaves a module that already holds the same source untouched", () => {
    const { dir, ast } = project(`
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, { tableName: "posts"; hooks: { beforeChange: "x" } }>
`)
    const hooksDir = join(dir, "hooks")
    writeHooksModule(dir, hooksDir, ast)
    const file = join(hooksDir, "_supatype", "hooks.ts")
    const past = new Date("2020-01-01T00:00:00Z")
    utimesSync(file, past, past)
    // Null, so push does not say it wrote the module again.
    expect(writeHooksModule(dir, hooksDir, ast)).toBeNull()
    expect(statSync(file).mtimeMs).toBe(past.getTime())
  })
})

describe("model hooks: doctor report", () => {
  const schema = `
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, {
  tableName: "posts"
  hooks: { beforeChange: "moderate-post" }
}>
`

  it("reports nothing for a schema with no hooks", () => {
    const { dir, ast } = project(`
import type { Model, UUID } from "@supatype/types"

export type Post = Model<{ id: UUID }, { tableName: "posts" }>
`)
    expect(hooksReport(dir, join(dir, "functions"), ast).declared).toEqual([])
  })

  it("marks a hook whose function is absent", () => {
    const { dir, ast } = project(schema)
    const report = hooksReport(dir, join(dir, "functions"), ast)
    expect(report.declared).toHaveLength(1)
    expect(report.missing).toHaveLength(1)
  })

  it("catches functions being switched off, which makes every hook inert silently", () => {
    const { dir, ast } = project(schema)
    addFunction(dir, "moderate-post")
    mkdirSync(join(dir, ".supatype"), { recursive: true })
    writeFileSync(
      join(dir, ".supatype", "manifest.json"),
      JSON.stringify({ functions_enabled: false, hooks: { posts: {} } }),
      "utf8",
    )

    const report = hooksReport(dir, join(dir, "functions"), ast)
    expect(report.missing).toEqual([])
    expect(report.functionsDisabled).toBe(true)
  })

  // 0.9.2: services are switched in one map now, the legacy key above still read beside it.
  it("catches functions switched off in the services map, and a switch there winning over the legacy key", () => {
    const { dir, ast } = project(schema)
    addFunction(dir, "moderate-post")
    mkdirSync(join(dir, ".supatype"), { recursive: true })
    const manifestPath = join(dir, ".supatype", "manifest.json")
    writeFileSync(manifestPath, JSON.stringify({ services: { functions: { enabled: false } }, hooks: { posts: {} } }), "utf8")
    expect(hooksReport(dir, join(dir, "functions"), ast).functionsDisabled).toBe(true)

    writeFileSync(
      manifestPath,
      JSON.stringify({ functions_enabled: false, services: { functions: { enabled: true } }, hooks: { posts: {} } }),
      "utf8",
    )
    expect(hooksReport(dir, join(dir, "functions"), ast).functionsDisabled).toBe(false)
  })

  it("catches a manifest with no hook map, so the server has nothing to call", () => {
    const { dir, ast } = project(schema)
    addFunction(dir, "moderate-post")
    mkdirSync(join(dir, ".supatype"), { recursive: true })
    writeFileSync(
      join(dir, ".supatype", "manifest.json"),
      JSON.stringify({ functions_enabled: true }),
      "utf8",
    )

    const report = hooksReport(dir, join(dir, "functions"), ast)
    expect(report.mapMissing).toBe(true)
    expect(report.functionsDisabled).toBe(false)
  })

  it("is clean when the function exists and the manifest agrees", () => {
    const { dir, ast } = project(schema)
    addFunction(dir, "moderate-post")
    mkdirSync(join(dir, ".supatype"), { recursive: true })
    writeFileSync(
      join(dir, ".supatype", "manifest.json"),
      JSON.stringify({ functions_enabled: true, hooks: { posts: { beforeChange: { function: "moderate-post" } } } }),
      "utf8",
    )

    const report = hooksReport(dir, join(dir, "functions"), ast)
    expect(report).toMatchObject({ missing: [], functionsDisabled: false, mapMissing: false })
  })
})

describe("a models array with something malformed in it", () => {
  /*
   * `x?.y` guards `x.y` being nullish, not `x` itself being null, so every one of these read
   * `model.annotations` off a null and threw a TypeError out of `supatype push`. Not reachable
   * from our own extractor, which never emits a null model; reachable from a hand-edited or
   * third-party AST, and the failure is a stack trace rather than the entry being skipped.
   *
   * Asserted over all four readers at once, because the hole was copied between them: three
   * already had it when the fourth was written, and only the fourth's own test found it.
   */
  const malformed = {
    models: [
      null,
      undefined,
      "posts",
      42,
      [],
      { annotations: null },
      { annotations: { db: null, platform: null } },
      // One real model at the end, so a reader that bailed out of the loop rather than skipping
      // the entry would be caught too.
      {
        name: "Post",
        annotations: {
          db: { tableName: "posts" },
          platform: {
            hooks: { beforeChange: { function: "moderate-post" } },
            validate: { title: { function: "check-title" } },
          },
        },
      },
    ],
  }

  it("skips the bad entries rather than throwing", () => {
    expect(() => declaredHooks(malformed)).not.toThrow()
    expect(() => manifestHooks(malformed)).not.toThrow()
    expect(() => declaredValidators(malformed)).not.toThrow()
    expect(() => manifestValidators(malformed)).not.toThrow()
  })

  it("still reads the models that are well formed", () => {
    expect(declaredHooks(malformed)).toEqual([
      { model: "Post", event: "beforeChange", function: "moderate-post" },
    ])
    expect(manifestHooks(malformed)["posts"]?.["beforeChange"]?.function).toBe("moderate-post")
    expect(declaredValidators(malformed)).toEqual([
      { model: "Post", field: "title", function: "check-title", table: "posts" },
    ])
    expect(manifestValidators(malformed)["posts"]?.["title"]?.function).toBe("check-title")
  })
})

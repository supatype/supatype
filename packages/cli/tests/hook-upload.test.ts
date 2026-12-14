import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { describe, expect, it } from "vitest"

import { FLATTENED_ADAPTER_IMPORT } from "@supatype/shared"
import { readHookUpload } from "../src/hook-upload.js"

function project(): { cwd: string; hooks: string } {
  const cwd = mkdtempSync(join(tmpdir(), "supatype-hook-upload-"))
  const hooks = join(cwd, "hooks")
  mkdirSync(hooks, { recursive: true })
  return { cwd, hooks }
}

function writeHook(hooks: string, name: string, source: string, extra?: Record<string, string>): void {
  const dir = join(hooks, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "index.ts"), source, "utf8")
  for (const [file, contents] of Object.entries(extra ?? {})) {
    writeFileSync(join(dir, file), contents, "utf8")
  }
}

/** An AST shaped as the extractor produces, carrying one hooked model. */
function astWith(hooks: Record<string, string>): unknown {
  return {
    models: [
      {
        name: "Post",
        fields: [],
        annotations: {
          db: { tableName: "posts" },
          platform: {
            hooks: Object.fromEntries(
              Object.entries(hooks).map(([event, fn]) => [event, { function: fn }]),
            ),
          },
        },
      },
    ],
  }
}

const HANDLER = `import { hook, type BeforeChange } from "../_supatype/hooks.ts"

const moderate: BeforeChange<"posts"> = async () => ({})
export default hook(moderate)
`

describe("readHookUpload", () => {
  it("is null when the schema names no hooks", () => {
    const { cwd, hooks } = project()
    expect(readHookUpload(cwd, hooks, astWith({}), "entry")).toBeNull()
  })

  it("rewrites the generated adapter import to the flattened name", () => {
    // The nested path cannot survive flattening, and this is the specifier our own scaffold writes.
    const { cwd, hooks } = project()
    writeHook(hooks, "moderate-post", HANDLER)

    const upload = readHookUpload(cwd, hooks, astWith({ beforeChange: "moderate-post" }), "entry")
    expect(upload?.handlers).toHaveLength(1)
    expect(upload?.handlers[0]?.source).toContain(FLATTENED_ADAPTER_IMPORT)
    expect(upload?.handlers[0]?.source).not.toContain("../_supatype/hooks.ts")
  })

  it("uploads only the handlers the schema names", () => {
    // An unnamed handler would sit on the worker holding the service-role key with nothing able to
    // call it. Uploading it buys nothing and widens what runs with that credential.
    const { cwd, hooks } = project()
    writeHook(hooks, "moderate-post", HANDLER)
    writeHook(hooks, "abandoned", HANDLER)

    const upload = readHookUpload(cwd, hooks, astWith({ beforeChange: "moderate-post" }), "entry")
    expect(upload?.handlers.map((h) => h.name)).toEqual(["moderate-post"])
  })

  it("carries the hook map alongside the sources", () => {
    // Both halves in one payload: a map naming a handler whose source has not arrived is the failure
    // this whole feature is meant to avoid.
    const { cwd, hooks } = project()
    writeHook(hooks, "moderate-post", HANDLER)

    const upload = readHookUpload(cwd, hooks, astWith({ beforeChange: "moderate-post" }), "entry")
    expect(upload?.map["posts"]?.["beforeChange"]?.function).toBe("moderate-post")
  })

  it("refuses a hook with a second file rather than dropping it", () => {
    // Silent truncation would deploy successfully and fail at import, which reads to the caller as
    // that table's writes being broken for no visible reason.
    const { cwd, hooks } = project()
    writeHook(hooks, "moderate-post", HANDLER, { "helpers.ts": "export const x = 1\n" })

    // Per-hook deploys: the hook is not sent, and why is said; the others still go.
    const upload = readHookUpload(cwd, hooks, astWith({ beforeChange: "moderate-post" }), "entry")
    expect(upload?.handlers).toEqual([])
    expect(upload?.failed.map((f) => f.name)).toEqual(["moderate-post"])
    expect(upload?.failed[0]?.reason).toMatch(/more than one file \(helpers\.ts\)/)
  })

  it("refuses a relative import it cannot resolve after flattening", () => {
    const { cwd, hooks } = project()
    writeHook(hooks, "moderate-post", `import { x } from "./helpers.ts"\nexport default () => x\n`)

    const upload = readHookUpload(cwd, hooks, astWith({ beforeChange: "moderate-post" }), "entry")
    expect(upload?.failed.map((f) => f.name)).toEqual(["moderate-post"])
    expect(upload?.failed[0]?.reason).toMatch(/imports \.\/helpers\.ts/)
  })

  it("leaves bare specifiers and URLs alone", () => {
    // Only relative paths depend on the layout. A hook is expected to import from npm: or https:.
    const { cwd, hooks } = project()
    writeHook(
      hooks,
      "moderate-post",
      `import { z } from "npm:zod"\nimport { j } from "https://esm.sh/joi"\n` + HANDLER,
    )

    const upload = readHookUpload(cwd, hooks, astWith({ beforeChange: "moderate-post" }), "entry")
    expect(upload?.handlers).toHaveLength(1)
  })

  it("names the missing handler when a declared hook has no source", () => {
    const { cwd, hooks } = project()

    const upload = readHookUpload(cwd, hooks, astWith({ beforeChange: "moderate-post" }), "entry")
    expect(upload?.failed.map((f) => f.name)).toEqual(["moderate-post"])
    expect(upload?.failed[0]?.reason).toMatch(/moderate-post\/index\.ts/)
  })

  // Per-hook deploys (Nic, 2026-11-01): each hook passes or fails on its own.
  it("checks each hook on its own: a bad one fails, the good one is still sent", () => {
    const { cwd, hooks } = project()
    writeHook(hooks, "good-hook", HANDLER)
    writeHook(hooks, "bad-hook", HANDLER, { "helpers.ts": "export const x = 1\n" })
    const ast = { models: [
      { name: "Post", fields: {}, annotations: { db: { tableName: "posts" }, platform: { hooks: { beforeChange: { function: "good-hook" } } } } },
      { name: "Memo", fields: {}, annotations: { db: { tableName: "memos" }, platform: { hooks: { beforeChange: { function: "bad-hook" } } } } },
    ] }
    const upload = readHookUpload(cwd, hooks, ast, "entry")
    expect(upload?.handlers.map((h) => h.name)).toEqual(["good-hook"])
    expect(upload?.failed.map((f) => f.name)).toEqual(["bad-hook"])
    expect(Object.keys(upload?.map ?? {}).sort()).toEqual(["memos", "posts"])
  })
})

/**
 * A linked push wrote the manifest's hook map on the stack, but not its validator map, so a
 * validator never ran on a remote self-host stack; it also never uploaded the validator's function.
 * Validators name functions in the same directory as hooks, so they travel with the hooks.
 */
describe("readHookUpload with validators", () => {
  function astWithValidator(): unknown {
    return {
      models: [
        {
          name: "Post",
          fields: [],
          annotations: { db: { tableName: "posts" }, platform: { validate: { title: { function: "check-title" } } } },
        },
      ],
    }
  }

  it("uploads the function a validator names, with no hook declared", () => {
    const { cwd, hooks } = project()
    writeHook(hooks, "check-title", HANDLER)
    const upload = readHookUpload(cwd, hooks, astWithValidator(), "entry")
    expect(upload?.handlers.map((handler) => handler.name)).toEqual(["check-title"])
    expect(upload?.map).toEqual({})
  })
})

// Review of round 7, item C6: a server writes the hook's directory back as the project keeps it.
describe("readHookUpload for a target that takes a hook's directory", () => {
  it("sends every file, the adapter import as the project writes it", () => {
    const { cwd, hooks } = project()
    writeHook(hooks, "moderate-post", `import { x } from "./helpers.ts"\n` + HANDLER, { "helpers.ts": "export const x = 1\n" })

    const upload = readHookUpload(cwd, hooks, astWith({ beforeChange: "moderate-post" }), "directory")
    expect(Object.keys(upload?.handlers[0]?.files ?? {}).sort()).toEqual(["helpers.ts", "index.ts"])
    expect(upload?.handlers[0]?.files?.["index.ts"]).toContain("../_supatype/hooks.ts")
  })
})

/** Shared code a hook imports from outside its folder is packed in at upload, never copied on disk. */
describe("readHookUpload for a hook importing code outside its folder", () => {
  function writeProjectFile(cwd: string, path: string, contents: string): void {
    const full = join(cwd, ...path.split("/"))
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, contents, "utf8")
  }

  function upload(cwd: string, hooks: string) {
    return readHookUpload(cwd, hooks, astWith({ beforeChange: "acme-hook" }), "directory")
  }

  const ENTRY = `import { a } from "../../functions/_shared/a.ts"\n` + HANDLER

  it("packs the shared file and what it imports, and rewrites every specifier that moved", () => {
    const { cwd, hooks } = project()
    writeHook(hooks, "acme-hook", ENTRY)
    writeProjectFile(cwd, "functions/_shared/a.ts", `import { b } from "./b.ts"\nexport const a = b\n`)
    writeProjectFile(cwd, "functions/_shared/b.ts", "export const b = 1\n")

    const result = upload(cwd, hooks)
    const handler = result?.handlers[0]
    expect(result?.failed).toEqual([])
    expect(Object.keys(handler?.files ?? {}).sort()).toEqual([
      "_outside/functions/_shared/a.ts",
      "_outside/functions/_shared/b.ts",
      "index.ts",
    ])
    expect(handler?.files?.["index.ts"]).toContain(`from "./_outside/functions/_shared/a.ts"`)
    expect(handler?.files?.["index.ts"]).toContain("../_supatype/hooks.ts")
    expect(handler?.source).toContain(`from "./_outside/functions/_shared/a.ts"`)
    expect(handler?.source).toContain(FLATTENED_ADAPTER_IMPORT)
    expect(handler?.files?.["_outside/functions/_shared/a.ts"]).toBe(`import { b } from "./b.ts"\nexport const a = b\n`)
  })

  it("packs a file imported by two files once, and points both at it", () => {
    const { cwd, hooks } = project()
    writeHook(hooks, "acme-hook", ENTRY, { "other.ts": `export { b } from "../../functions/_shared/b.ts"\n` })
    writeProjectFile(cwd, "functions/_shared/a.ts", `import { b } from "./b.ts"\nexport const a = b\n`)
    writeProjectFile(cwd, "functions/_shared/b.ts", "export const b = 1\n")

    const files = upload(cwd, hooks)?.handlers[0]?.files ?? {}
    expect(Object.keys(files).filter((path) => path.endsWith("b.ts"))).toEqual(["_outside/functions/_shared/b.ts"])
    expect(files["other.ts"]).toBe(`export { b } from "./_outside/functions/_shared/b.ts"\n`)
  })

  it("follows a cycle without looping", () => {
    const { cwd, hooks } = project()
    writeHook(hooks, "acme-hook", ENTRY)
    writeProjectFile(cwd, "functions/_shared/a.ts", `import "./b.ts"\nexport const a = 1\n`)
    writeProjectFile(cwd, "functions/_shared/b.ts", `import "./a.ts"\nexport const b = 1\n`)

    const result = upload(cwd, hooks)
    expect(result?.failed).toEqual([])
    expect(Object.keys(result?.handlers[0]?.files ?? {})).toHaveLength(3)
  })

  it("points a shared file that imports back into the hook at the hook's own file", () => {
    const { cwd, hooks } = project()
    writeHook(hooks, "acme-hook", ENTRY, { "own.ts": "export const own = 1\n" })
    writeProjectFile(cwd, "functions/_shared/a.ts", `import { own } from "../../hooks/acme-hook/own.ts"\nexport const a = own\n`)

    const files = upload(cwd, hooks)?.handlers[0]?.files ?? {}
    expect(files["_outside/functions/_shared/a.ts"]).toContain(`from "../../../own.ts"`)
  })

  it("refuses an import that leaves the project, naming the file", () => {
    const { cwd, hooks } = project()
    writeHook(hooks, "acme-hook", `import { x } from "../../../../elsewhere.ts"\n` + HANDLER)

    const result = upload(cwd, hooks)
    expect(result?.handlers).toEqual([])
    expect(result?.failed[0]?.reason).toMatch(/\.\.\/\.\.\/\.\.\/\.\.\/elsewhere\.ts/)
    expect(result?.failed[0]?.reason).toMatch(/outside the project/)
  })

  it("refuses an import of a file that does not exist, naming it", () => {
    const { cwd, hooks } = project()
    writeHook(hooks, "acme-hook", ENTRY)

    const result = upload(cwd, hooks)
    expect(result?.handlers).toEqual([])
    expect(result?.failed[0]?.reason).toMatch(/functions\/_shared\/a\.ts/)
    expect(result?.failed[0]?.reason).toMatch(/does not exist/)
  })

  it("refuses a sibling import that is missing, as before", () => {
    const { cwd, hooks } = project()
    writeHook(hooks, "acme-hook", `import { x } from "./helpers.ts"\n` + HANDLER)

    const result = upload(cwd, hooks)
    expect(result?.failed[0]?.reason).toMatch(/\.\/helpers\.ts/)
  })

  it("states the cap when a hook pulls in too many outside files", () => {
    const { cwd, hooks } = project()
    const imports = Array.from({ length: 51 }, (_, i) => `import "../../shared/f${i}.ts"\n`).join("")
    writeHook(hooks, "acme-hook", imports + HANDLER)
    for (let i = 0; i < 51; i++) writeProjectFile(cwd, `shared/f${i}.ts`, "export {}\n")

    expect(upload(cwd, hooks)?.failed[0]?.reason).toMatch(/more than 50/)
  })

  it("refuses a hook that already has a file at the reserved path", () => {
    const { cwd, hooks } = project()
    mkdirSync(join(hooks, "acme-hook", "_outside", "functions", "_shared"), { recursive: true })
    writeHook(hooks, "acme-hook", ENTRY, { "_outside/functions/_shared/a.ts": "export const a = 0\n" })
    writeProjectFile(cwd, "functions/_shared/a.ts", "export const a = 1\n")

    expect(upload(cwd, hooks)?.failed[0]?.reason).toMatch(/_outside/)
  })
})

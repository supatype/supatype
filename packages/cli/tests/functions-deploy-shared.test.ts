import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { readFunctionFiles } from "../src/commands/functions.js"

/**
 * A function's source as the deploy request carries it. The generated functions/_supatype helpers
 * and the project's functions/_shared are imported as `../_supatype/x.ts`, which a deploy that sent
 * only the function's own directory left unresolvable on Cloud (the worker said "Module not found").
 */

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A functions directory holding `files`, by path under it. */
function functionsDir(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "supatype-deploy-shared-"))
  roots.push(root)
  for (const [path, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), source, "utf8")
  }
  return root
}

const entry = (root: string, name: string, kind: "dir" | "file" = "dir") =>
  kind === "dir"
    ? { name, entrypoint: join(root, name, "index.ts"), path: join(root, name) }
    : { name, entrypoint: join(root, `${name}.ts`), path: join(root, `${name}.ts`) }

describe("function deploy shared imports", () => {
  it("sends the _supatype and _shared files a directory function imports, by path under the functions root", () => {
    const root = functionsDir({
      "tool/index.ts": 'import { tools } from "../_supatype/mcp-tools.ts"\nimport { ctx } from "../_shared/x.ts"\nexport default () => [tools, ctx]',
      "tool/lib/helper.ts": 'import { y } from "../../_shared/y.ts"\nexport const h = y',
      "_supatype/mcp-tools.ts": 'export { z } from "./inner.ts"',
      "_supatype/inner.ts": "export const z = 1",
      "_shared/x.ts": "export const ctx = 1",
      "_shared/y.ts": "export const y = 1",
      "_shared/unused.ts": "export const unused = 1",
    })
    const sent = readFunctionFiles(entry(root, "tool"))
    expect(Object.keys(sent.files ?? {}).sort()).toEqual(["index.ts", "lib/helper.ts"])
    expect(sent.shared).toEqual({
      "_supatype/mcp-tools.ts": 'export { z } from "./inner.ts"',
      "_supatype/inner.ts": "export const z = 1",
      "_shared/x.ts": "export const ctx = 1",
      "_shared/y.ts": "export const y = 1",
    })
  })

  it("sends shared files for a function kept as <name>.ts", () => {
    const root = functionsDir({
      "solo.ts": 'import { x } from "./_shared/x.ts"\nexport default () => x',
      "_shared/x.ts": "export const x = 1",
    })
    const sent = readFunctionFiles(entry(root, "solo", "file"))
    expect(sent.shared).toEqual({ "_shared/x.ts": "export const x = 1" })
  })

  it("leaves out another function's files, files outside the root, and imports that resolve to nothing", () => {
    const root = functionsDir({
      "a/index.ts": 'import "../b/index.ts"\nimport "../../outside.ts"\nimport "../_shared/missing.ts"\nimport "npm:zod"',
      "b/index.ts": "export default 1",
    })
    expect(readFunctionFiles(entry(root, "a")).shared).toBeUndefined()
  })
})

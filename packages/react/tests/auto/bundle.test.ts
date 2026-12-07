import { fileURLToPath } from "node:url"
import { build, type Metafile } from "esbuild"
import { beforeAll, describe, expect, it } from "vitest"

/**
 * What the auto entries ship. CodeMirror and Lexical are optional and large, so nothing reachable
 * from `@supatype/react/auto` may import either, statically or dynamically: an app that does not
 * switch the editors on builds without them installed. `@supatype/react/auto/editors` is the one
 * entry that reaches them, and it does so only through dynamic imports, so each editor stays in a
 * chunk of its own that loads on first use.
 */

const EDITOR_PACKAGES = /node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?(?:codemirror|@codemirror|@lezer|lexical|@lexical)\//
const source = (path: string): string => fileURLToPath(new URL(`../../src/${path}`, import.meta.url))

/** Bundles `entry` with code splitting, leaving React and the workspace packages out. */
async function bundle(entry: string): Promise<Metafile> {
  const result = await build({
    entryPoints: [source(entry)],
    bundle: true,
    splitting: true,
    format: "esm",
    outdir: "out",
    write: false,
    metafile: true,
    platform: "browser",
    jsx: "automatic",
    logLevel: "silent",
    external: ["react", "react/*", "react-dom", "react-dom/*", "@supatype/*"],
  })
  return result.metafile
}

/** The output files `file` loads before it runs: itself and everything it imports statically. */
function staticClosure(meta: Metafile, file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen
  seen.add(file)
  for (const imp of meta.outputs[file]?.imports ?? []) {
    if (imp.kind === "import-statement") staticClosure(meta, imp.path, seen)
  }
  return seen
}

const holdsEditor = (meta: Metafile, file: string): boolean => Object.keys(meta.outputs[file]?.inputs ?? {}).some((input) => EDITOR_PACKAGES.test(input.replaceAll("\\", "/")))

function entryFile(meta: Metafile): string {
  const found = Object.entries(meta.outputs).find(([, out]) => out.entryPoint !== undefined)
  if (!found) throw new Error("the build made no entry file")
  return found[0]
}

describe.each([["auto/index.ts"], ["auto/inputs/FieldInput.tsx"]])("the bundle of %s", (entry) => {
  let meta: Metafile
  beforeAll(async () => { meta = await bundle(entry) }, 120_000)

  it("holds no CodeMirror or Lexical code, in any chunk, loaded up front or on demand", () => {
    expect(Object.keys(meta.outputs).filter((file) => holdsEditor(meta, file))).toEqual([])
    expect(Object.keys(meta.inputs).filter((path) => EDITOR_PACKAGES.test(path.replaceAll("\\", "/")))).toEqual([])
  })
})

describe("the bundle of auto/editors.ts", () => {
  let meta: Metafile
  beforeAll(async () => { meta = await bundle("auto/editors.ts") }, 120_000)

  it("holds no CodeMirror or Lexical code in anything it loads up front", () => {
    expect([...staticClosure(meta, entryFile(meta))].filter((file) => holdsEditor(meta, file))).toEqual([])
  })

  it("holds the editors in chunks of their own, which it loads on demand", () => {
    const upFront = staticClosure(meta, entryFile(meta))
    const lazyWithEditor = Object.keys(meta.outputs).filter((file) => !upFront.has(file) && holdsEditor(meta, file))
    expect(lazyWithEditor.length).toBeGreaterThan(0)
  })

  it("reaches the editors through dynamic imports", () => {
    const dynamic = Object.values(meta.outputs).flatMap((out) => out.imports.filter((i) => i.kind === "dynamic-import").map((i) => i.path))
    const editorChunks = Object.keys(meta.outputs).filter((file) => holdsEditor(meta, file))
    expect(editorChunks.some((file) => dynamic.includes(file))).toBe(true)
  })
})

import { fileURLToPath } from "node:url"
import { build, type Metafile } from "esbuild"
import { beforeAll, describe, expect, it } from "vitest"

/**
 * What a form of text inputs ships. CodeMirror and Lexical are optional and large, so the code of
 * either must sit in chunks that load on first use of a code, JSON, XML or rich text input, and in
 * none that a form of plain fields loads up front.
 */

const EDITOR_PACKAGES = /node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?(?:codemirror|@codemirror|@lezer|lexical|@lexical)\//
const ENTRY = fileURLToPath(new URL("../../src/auto/inputs/FieldInput.tsx", import.meta.url))

let meta: Metafile

beforeAll(async () => {
  const result = await build({
    entryPoints: [ENTRY],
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
  meta = result.metafile
}, 120_000)

/** The output files `file` loads before it runs: itself and everything it imports statically. */
function staticClosure(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen
  seen.add(file)
  for (const imp of meta.outputs[file]?.imports ?? []) {
    if (imp.kind === "import-statement") staticClosure(imp.path, seen)
  }
  return seen
}

const holdsEditor = (file: string): boolean => Object.keys(meta.outputs[file]?.inputs ?? {}).some((input) => EDITOR_PACKAGES.test(input))

function entryFile(): string {
  const found = Object.entries(meta.outputs).find(([, out]) => out.entryPoint !== undefined)
  if (!found) throw new Error("the build made no entry file")
  return found[0]
}

describe("the bundle of a form of inputs", () => {
  it("holds no CodeMirror or Lexical code in anything it loads up front", () => {
    const upFront = [...staticClosure(entryFile())]
    expect(upFront.filter(holdsEditor)).toEqual([])
  })

  it("holds the editors in chunks of their own, which it loads on demand", () => {
    const upFront = staticClosure(entryFile())
    const lazyWithEditor = Object.keys(meta.outputs).filter((file) => !upFront.has(file) && holdsEditor(file))
    expect(lazyWithEditor.length).toBeGreaterThan(0)
  })

  it("reaches the editor chunks only through dynamic imports", () => {
    const dynamic = Object.values(meta.outputs).flatMap((out) => out.imports.filter((i) => i.kind === "dynamic-import").map((i) => i.path))
    const editorChunks = Object.keys(meta.outputs).filter(holdsEditor)
    expect(editorChunks.some((file) => dynamic.includes(file))).toBe(true)
  })
})

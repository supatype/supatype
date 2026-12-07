import { fileURLToPath } from "node:url"
import { build, type Metafile } from "esbuild"
import { beforeAll, describe, expect, it } from "vitest"

/**
 * What an app that never imports `@supatype/react/auto` ships. The main entry may hold the one small
 * context the provider fills from its `models` prop, and nothing else of the auto parts: no input,
 * table, form, part or editor.
 */

const EDITOR_PACKAGES = /node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?(?:codemirror|@codemirror|@lezer|lexical|@lexical)\//
const AUTO_SOURCE = /(?:^|\/)src\/auto\//
const ENTRY = fileURLToPath(new URL("../../src/index.ts", import.meta.url))

/** The only file of the auto folder the main entry holds: the context the provider fills. */
const ALLOWED_AUTO_FILES = ["src/auto/model-details-context.ts"]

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

const inputs = (): string[] => Object.keys(meta.inputs).map((path) => path.replaceAll("\\", "/"))

describe("the bundle of the main entry", () => {
  it("holds no auto code beyond the provider's context", () => {
    const held = inputs().filter((path) => AUTO_SOURCE.test(path) && !ALLOWED_AUTO_FILES.some((ok) => path.endsWith(ok)))
    expect(held).toEqual([])
  })

  it("holds no CodeMirror or Lexical code", () => {
    expect(inputs().filter((path) => EDITOR_PACKAGES.test(path))).toEqual([])
  })
})

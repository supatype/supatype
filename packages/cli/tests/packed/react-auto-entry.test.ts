import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isArrayOf, isJsonObject, isShape, isString } from "@supatype/shared"
import { parseJsonAs } from "../support/json.js"
import { fileSpec, packWorkspacePackage, run } from "./release-fixture.js"

/**
 * `@supatype/react/auto` as an app gets it: the packages packed, installed by npm into an empty
 * project, then typechecked with the project's own TypeScript and bundled with esbuild. Nothing
 * here reads the checkout's source, so a missing `exports` entry, a declaration file that is not
 * published, or a type that only resolves inside the monorepo fails here and nowhere else.
 *
 * Needs network access for npm, so it runs from `test:packed`, not the default suite.
 */

const WORKSPACE_PACKAGES = ["types", "client", "common", "ui", "react"] as const

/** Everything the app imports, as a plain consumer would write it. */
const APP_SOURCE = `import { SupatypeProvider } from "@supatype/react"
import {
  AutoForm,
  AutoInput,
  AutoPartsProvider,
  AutoSubmit,
  AutoTable,
  FieldInput,
  TextInput,
  useAutoParts,
  useRecordForm,
  useRecordList,
  type AutoFormClassNames,
  type AutoParts,
  type RecordList,
  type TableClassNames,
} from "@supatype/react/auto"

export const tableClasses: TableClassNames = { row: "row", cell: "cell" }
export const formClasses: AutoFormClassNames = { field: "field", submit: "submit" }
export const parts: Partial<AutoParts> = {}
export const inputs = [FieldInput, TextInput, AutoInput, AutoSubmit, AutoPartsProvider]
export const hooks = [useAutoParts, useRecordForm, useRecordList]

export function listed(list: RecordList): number {
  return list.rows.length
}

export function Screen({ client }: { client: Parameters<typeof SupatypeProvider>[0]["client"] }) {
  return (
    <SupatypeProvider client={client}>
      <AutoTable model="posts" classNames={tableClasses} />
      <AutoForm model="posts" classNames={formClasses} />
    </SupatypeProvider>
  )
}

// @ts-expect-error a table needs the name of a model
export const missingModel = <AutoTable />
`

/** What an app that never imports the auto parts writes. */
const MAIN_ONLY_SOURCE = `import { SupatypeProvider, useQuery } from "@supatype/react"

export { SupatypeProvider, useQuery }
`

/** The project's tsconfig for one module setting: how an app that bundles, and one that runs on Node, resolves the package. */
const tsconfigFor = (module: string, moduleResolution: string): object => ({
  compilerOptions: {
    target: "ES2022",
    module,
    moduleResolution,
    lib: ["ES2022", "DOM"],
    jsx: "react-jsx",
    strict: true,
    exactOptionalPropertyTypes: true,
    skipLibCheck: false,
    noEmit: true,
  },
  include: ["src"],
})

const isMeta = isShape({ inputs: isJsonObject })
const isExportsOf = isShape({ exports: isJsonObject })

interface Consumer {
  root: string
  dir: string
  install: ReturnType<typeof run>
}

function consumerPackageJson(tarballs: Record<string, string>): string {
  const specs = Object.fromEntries(WORKSPACE_PACKAGES.map((name) => [`@supatype/${name}`, fileSpec(tarballs[name] ?? "")]))
  return JSON.stringify({
    name: "empty-app",
    private: true,
    type: "module",
    dependencies: { react: "19.2.0", "react-dom": "19.2.0", "@supatype/react": specs["@supatype/react"] },
    devDependencies: { typescript: "5.9.3", esbuild: "0.25.12", "@types/react": "19.2.14", "@types/react-dom": "19.2.3" },
    overrides: specs,
  }, null, 2)
}

function makeConsumer(): Consumer {
  const root = mkdtempSync(join(tmpdir(), "supatype-react-auto-"))
  const packs = join(root, "tarballs")
  mkdirSync(packs)
  const tarballs = Object.fromEntries(WORKSPACE_PACKAGES.map((name) => [name, packWorkspacePackage(name, packs)]))
  const dir = join(root, "app")
  mkdirSync(join(dir, "src"), { recursive: true })
  writeFileSync(join(dir, "package.json"), consumerPackageJson(tarballs))
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify(tsconfigFor("ESNext", "Bundler"), null, 2))
  writeFileSync(join(dir, "tsconfig.node16.json"), JSON.stringify(tsconfigFor("Node16", "Node16"), null, 2))
  writeFileSync(join(dir, "build.mjs"), BUILD_SCRIPT)
  writeFileSync(join(dir, "src", "app.tsx"), APP_SOURCE)
  writeFileSync(join(dir, "src", "main-only.tsx"), MAIN_ONLY_SOURCE)
  const install = run("npm", ["install", "--no-audit", "--no-fund"], dir)
  return { root, dir, install }
}

function output(result: ReturnType<typeof run>): string {
  return `exit ${result.status}\n${result.stdout}\n${result.stderr}`
}

/**
 * Bundles one entry through esbuild's API, so it runs the same on every platform, and writes what
 * happened: the files used, or the specifiers that could not be resolved.
 */
const BUILD_SCRIPT = `import { build } from "esbuild"
import { writeFileSync } from "node:fs"
const [entry, reportFile, externals] = process.argv.slice(2)
const options = { entryPoints: [entry], bundle: true, format: "esm", splitting: true, outdir: "out", platform: "browser", jsx: "automatic", metafile: true, logLevel: "silent", external: JSON.parse(externals) }
const report = await build(options).then(
  (result) => ({ inputs: Object.keys(result.metafile.inputs), unresolved: [] }),
  (failure) => ({ inputs: [], unresolved: failure.errors.map((e) => e.text) }),
)
writeFileSync(reportFile, JSON.stringify(report))
`

const isStringArray = isArrayOf(isString)
const isReport = isShape({ inputs: isStringArray, unresolved: isStringArray })
const isPeersOf = isShape({ peerDependenciesMeta: isJsonObject })

interface Bundled {
  /** The files bundled, with forward slashes. Empty when the build failed. */
  inputs: string[]
  /** The messages of a failed build. */
  unresolved: string[]
}

/** The packages the installed `@supatype/react` lists as optional peers: the editors. */
function optionalPeers(consumer: Consumer): string[] {
  const text = readFileSync(join(consumer.dir, "node_modules", "@supatype", "react", "package.json"), "utf8")
  return Object.keys(parseJsonAs(text, isPeersOf).peerDependenciesMeta)
}

/** Bundles `entry` as the app's own packages are installed, leaving `external` for the app's server to supply. */
function bundle(consumer: Consumer, entry: string, external: readonly string[]): Bundled {
  const report = join(consumer.root, `${entry}.report.json`)
  const result = run(process.execPath, ["build.mjs", join("src", entry), report, JSON.stringify(external)], consumer.dir)
  if (result.status !== 0) throw new Error(output(result))
  const parsed = parseJsonAs(readFileSync(report, "utf8"), isReport)
  return { inputs: parsed.inputs.map((path) => path.replaceAll("\\", "/")), unresolved: parsed.unresolved }
}

let consumer: Consumer | undefined

function current(): Consumer {
  if (consumer === undefined) throw new Error("the consumer project was not made")
  return consumer
}

beforeAll(() => {
  consumer = makeConsumer()
}, 600_000)

afterAll(() => {
  if (consumer !== undefined) rmSync(consumer.root, { recursive: true, force: true })
})

describe("@supatype/react/auto in an empty project", () => {
  it("installs from the packed tarballs", () => {
    expect(current().install.status, output(current().install)).toBe(0)
    expect(existsSync(join(current().dir, "node_modules", "@supatype", "react", "dist", "auto", "index.js"))).toBe(true)
  })

  it("resolves its types under the project's own settings", () => {
    const result = run(process.execPath, [join("node_modules", "typescript", "bin", "tsc"), "--project", "tsconfig.json"], current().dir)
    expect(result.status, output(result)).toBe(0)
  })

  it("resolves its types under Node16 module resolution", () => {
    const result = run(process.execPath, [join("node_modules", "typescript", "bin", "tsc"), "--project", "tsconfig.node16.json"], current().dir)
    expect(result.status, output(result)).toBe(0)
  })

  it("bundles, with the editors it does not install left to the app's server", () => {
    const { inputs } = bundle(current(), "app.tsx", optionalPeers(current()))
    expect(inputs.some((path) => path.includes("@supatype/react/dist/auto/table/AutoTable.js"))).toBe(true)
  })

  // A bundler resolves a dynamic import when it builds, installed or not, so an app that skips an
  // optional editor has to mark it external. Pins which packages that applies to, as the docs say.
  it("fails to bundle without the editors only because they are not installed, and says which", () => {
    const { unresolved } = bundle(current(), "app.tsx", [])
    const named = unresolved.map((text) => /Could not resolve "([^"]+)"/.exec(text)?.[1] ?? text)
    const peers = optionalPeers(current())
    expect(named.length).toBeGreaterThan(0)
    expect(named.filter((name) => !peers.some((peer) => name === peer || name.startsWith(`${peer}/`)))).toEqual([])
  })

  it("holds none of the auto parts in an app that only imports the main entry", () => {
    const { inputs, unresolved } = bundle(current(), "main-only.tsx", [])
    expect(unresolved).toEqual([])
    const held = inputs.filter((path) => path.includes("@supatype/react/dist/auto/") && !path.endsWith("model-details-context.js"))
    expect(held).toEqual([])
  })
})

/** Every file an `exports` map points at, whatever the condition. */
function exportTargets(exports: Record<string, unknown>): string[] {
  return Object.values(exports).flatMap((entry) => {
    if (typeof entry === "string") return [entry]
    return isJsonObject(entry) ? Object.values(entry).filter(isString) : []
  })
}

describe("the packed package", () => {
  const packageDir = (): string => join(current().dir, "node_modules", "@supatype", "react")

  it("names the entry in its exports", () => {
    const text = readFileSync(join(packageDir(), "package.json"), "utf8")
    expect(Object.keys(parseJsonAs(text, isExportsOf).exports)).toEqual([".", "./auto"])
  })

  it("holds every file its exports point at", () => {
    const text = readFileSync(join(packageDir(), "package.json"), "utf8")
    const targets = exportTargets(parseJsonAs(text, isExportsOf).exports)
    expect(targets.length).toBeGreaterThan(0)
    expect(targets.filter((target) => !existsSync(join(packageDir(), target)))).toEqual([])
  })

  it("holds no source or tests, which an app never reads", () => {
    expect(["src", "tests"].filter((name) => existsSync(join(packageDir(), name)))).toEqual([])
  })
})

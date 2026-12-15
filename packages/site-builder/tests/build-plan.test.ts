import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { resolveBuildPlan, resolveInsideSource, resolveOutputDirectory, splitBuildCommand } from "../src/build-plan.js"

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempSource(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "supatype-plan-"))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, ...path.split("/"))
    mkdirSync(join(full, ".."), { recursive: true })
    writeFileSync(full, content)
  }
  return root
}

const VITE_PACKAGE = JSON.stringify({ dependencies: { vite: "^6" } })

describe("resolveBuildPlan", () => {
  it("detects the framework, default build command, output directory and package manager with the CLI", () => {
    const root = tempSource({ "package.json": VITE_PACKAGE, "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" })
    const plan = resolveBuildPlan({}, root)
    expect(plan).toEqual({
      sourceRoot: root,
      appDir: root,
      framework: "vite",
      buildCommand: "vite build",
      outputDir: join(root, "dist"),
      spa: true,
      packageManager: "pnpm",
    })
  })

  it("maps every manifest setting and resolves the app directory inside the source tree", () => {
    const root = tempSource({ "apps/web/package.json": VITE_PACKAGE })
    const plan = resolveBuildPlan(
      {
        framework: "astro",
        packageManager: "bun",
        buildCommand: "astro build --mode staging",
        outputDirectory: "out",
        directory: "./apps/web",
        spa: false,
      },
      root,
    )
    expect(plan.appDir).toBe(join(root, "apps", "web"))
    expect(plan.framework).toBe("astro")
    expect(plan.buildCommand).toBe("astro build --mode staging")
    expect(plan.outputDir).toBe(join(root, "apps", "web", "out"))
    expect(plan.spa).toBe(false)
    expect(plan.packageManager).toBe("bun")
  })

  it("supports a static site whose output directory is the source root", () => {
    const root = tempSource({ "index.html": "<h1>hi</h1>" })
    const plan = resolveBuildPlan({ framework: "static" }, root)
    expect(plan.framework).toBe("static")
    expect(plan.buildCommand).toBe("")
    expect(plan.outputDir).toBe(root)
    expect(plan.spa).toBe(true)
  })

  it("refuses directories and output paths escaping the source tree", () => {
    const root = tempSource({ "package.json": VITE_PACKAGE })
    expect(() => resolveBuildPlan({ directory: "../outside" }, root)).toThrow("build.directory")
    expect(() => resolveBuildPlan({ outputDirectory: "../../outside" }, root)).toThrow("outputDirectory")
    expect(() => resolveBuildPlan({ outputDirectory: "../sibling" }, root)).toThrow("build.outputDirectory")
    expect(() => resolveBuildPlan({ outputDirectory: "/tmp/outside" }, root)).toThrow("outputDirectory")
    expect(() => resolveBuildPlan({ framework: "not-a-framework" }, root)).toThrow("not a known framework")
    expect(() => resolveBuildPlan({}, tempSource({}))).toThrow("Could not detect frontend framework")
  })

  it("checks explicit framework static constraints with the CLI", () => {
    const root = tempSource({ "package.json": JSON.stringify({ dependencies: { next: "^15" } }), "next.config.js": "" })
    expect(() => resolveBuildPlan({}, root)).toThrow("static export only")
  })
})

describe("path helpers", () => {
  it("resolves only paths inside the source root", () => {
    const root = tempSource({})
    expect(resolveInsideSource(root, ".", "directory")).toBe(root)
    expect(resolveInsideSource(root, "app/web", "directory")).toBe(join(root, "app", "web"))
    expect(() => resolveInsideSource(root, "/abs", "directory")).toThrow("relative POSIX")
    expect(() => resolveInsideSource(root, "a/../b", "directory")).toThrow("relative POSIX")
    expect(() => resolveOutputDirectory(root, join(root, "..", "x"))).toThrow("inside the source tree")
  })
})

describe("splitBuildCommand", () => {
  it("splits the manifest build command into CLI arguments", () => {
    expect(splitBuildCommand("vite build --mode staging")).toEqual(["vite", "build", "--mode", "staging"])
    expect(splitBuildCommand("")).toEqual([])
  })
})

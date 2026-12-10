import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { installedTypesVersion } from "../src/types-version.js"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "supatype-types-version-"))
  dirs.push(dir)
  return dir
}

function install(root: string, packageJson: string): void {
  mkdirSync(join(root, "node_modules", "@supatype", "types"), { recursive: true })
  writeFileSync(join(root, "node_modules", "@supatype", "types", "package.json"), packageJson)
}

describe("the installed @supatype/types version", () => {
  it("reads it from the project's node_modules", () => {
    const root = project()
    install(root, JSON.stringify({ name: "@supatype/types", version: "0.17.1" }))
    expect(installedTypesVersion(root)).toBe("0.17.1")
  })

  it("finds one hoisted above the project, as a workspace installs it", () => {
    const root = project()
    install(root, JSON.stringify({ version: "0.16.0" }))
    mkdirSync(join(root, "apps", "web"), { recursive: true })
    expect(installedTypesVersion(join(root, "apps", "web"))).toBe("0.16.0")
  })

  it("is undefined when nothing is installed, or the file cannot be read", () => {
    const root = project()
    install(root, "not json")
    expect(installedTypesVersion(root)).toBeUndefined()
    expect(installedTypesVersion(project())).toBeUndefined()
  })
})

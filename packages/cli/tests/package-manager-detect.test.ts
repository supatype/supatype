import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { detectPackageManager } from "../src/app/framework.js"
import { tempProject } from "./support/command-run.js"

let project: { dir: string; remove: () => void }

beforeEach(() => {
  project = tempProject("package-manager-detect")
})

afterEach(() => project.remove())

function writePackageJson(dir: string, body: Record<string, unknown>): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "package.json"), JSON.stringify(body))
}

describe("detectPackageManager", () => {
  it("recognises bun.lock", () => {
    writeFileSync(join(project.dir, "bun.lock"), "")
    expect(detectPackageManager(project.dir)).toBe("bun")
  })

  it("recognises the binary bun.lockb", () => {
    writeFileSync(join(project.dir, "bun.lockb"), "")
    expect(detectPackageManager(project.dir)).toBe("bun")
  })

  it("uses the packageManager field in package.json", () => {
    writePackageJson(project.dir, { name: "app", packageManager: "bun@1.2.0" })
    expect(detectPackageManager(project.dir)).toBe("bun")
  })

  it("prefers bun.lock over a package-lock.json an npm install left behind", () => {
    writeFileSync(join(project.dir, "bun.lock"), "")
    writeFileSync(join(project.dir, "package-lock.json"), "{}")
    expect(detectPackageManager(project.dir)).toBe("bun")
  })

  it("finds the workspace lockfile above the app directory", () => {
    writeFileSync(join(project.dir, "bun.lock"), "")
    const appDir = join(project.dir, "apps", "web")
    writePackageJson(appDir, { name: "web" })
    expect(detectPackageManager(appDir)).toBe("bun")
  })

  it("still recognises pnpm and yarn lockfiles", () => {
    writeFileSync(join(project.dir, "pnpm-lock.yaml"), "")
    expect(detectPackageManager(project.dir)).toBe("pnpm")

    const other = tempProject("package-manager-detect-yarn")
    try {
      writeFileSync(join(other.dir, "yarn.lock"), "")
      expect(detectPackageManager(other.dir)).toBe("yarn")
    } finally {
      other.remove()
    }
  })
})

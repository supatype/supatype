import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { runCommand, tempProject } from "./support/command-run.js"
import { projectConfig } from "./support/project-config.js"

/**
 * `supatype deploy --skip-build --yes` on a project with a static app but no `build` section printed
 * nothing, exited 0 and deployed nothing. It now says why and shows the line to add.
 */
let config: SupatypeProjectConfig = projectConfig()
const loadConfig = vi.fn((): SupatypeProjectConfig => config)
vi.mock("../src/config.js", async (importOriginal) => ({ ...(await importOriginal<object>()), loadConfig }))

const { registerDeploy, noBuildSectionMessage } = await import("../src/commands/deploy.js")

let project: { dir: string; remove: () => void }

beforeEach(() => {
  project = tempProject("deploy-no-build-section")
})

afterEach(() => project.remove())

describe("supatype deploy with no build section", () => {
  it("says no app was deployed and shows the static build line to add", async () => {
    config = projectConfig({ app: { mode: "static", static_dir: "./public" } })
    const run = await runCommand(registerDeploy, ["deploy", "--skip-build", "--yes"], project.dir)
    expect(run.exitCode).toBeUndefined()
    expect(run.output).toContain("No app was deployed")
    expect(run.output).toContain("no `build` section")
    expect(run.output).toContain('build: { framework: "static", directory: "./public" }')
    expect(run.output).toContain("--skip-build")
  })

  it("is still an error under --app-only", async () => {
    config = projectConfig({ app: { mode: "static", static_dir: "./public" } })
    const run = await runCommand(registerDeploy, ["deploy", "--app-only"], project.dir)
    expect(run.exitCode).toBe(1)
    expect(run.output).toContain("No build section found")
  })
})

describe("noBuildSectionMessage", () => {
  it("uses the project's own static_dir", () => {
    const text = noBuildSectionMessage({ mode: "static", static_dir: " ./site " }, false)
    expect(text).toContain('build: { framework: "static", directory: "./site" }')
  })

  it("mentions the skipped schema step only under --skip-build", () => {
    const app = { mode: "static", static_dir: "./public" } as const
    expect(noBuildSectionMessage(app, true)).toContain("schema step was also skipped")
    expect(noBuildSectionMessage(app, false)).not.toContain("schema")
  })

  it("gives a generic example when the app is not static", () => {
    const text = noBuildSectionMessage({ mode: "none" }, false)
    expect(text).toContain("no `build` section")
    expect(text).toContain("build: {")
    expect(text).not.toContain('"static"')
  })
})

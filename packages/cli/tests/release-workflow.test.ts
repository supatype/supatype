import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { parse } from "yaml"

import { IMAGES } from "../../../scripts/release-state.mjs"

interface Step {
  uses?: string
  run?: string
  with?: Record<string, string>
}

interface Job {
  needs?: string | string[]
  if?: string
  outputs?: Record<string, string>
  steps?: Step[]
}

interface Workflow {
  on: { workflow_dispatch?: { inputs?: Record<string, object> } | null }
  jobs: Record<string, Job>
}

const workflow = (name: string): string => readFileSync(join(import.meta.dirname, "../../../.github/workflows", name), "utf8")
function isWorkflow(value: unknown): value is Workflow {
  return typeof value === "object" && value !== null && "on" in value && "jobs" in value
}

function parsedWorkflow(name: string): Workflow {
  const parsed: unknown = parse(workflow(name))
  if (!isWorkflow(parsed)) throw new Error(`${name} is not a workflow`)
  return parsed
}

const release = parsedWorkflow("release.yml")

const needsOf = (name: string): string[] => [release.jobs[name]?.needs ?? []].flat()

/** Every job `name` waits for, directly or through another. */
const ancestors = (name: string): string[] => needsOf(name).flatMap((need) => [need, ...ancestors(need)])

const afterPublished = Object.keys(release.jobs).filter((name) => ancestors(name).includes("published"))

/** The job that publishes each target, and the flag of the `published` job it is gated on. */
const TARGETS: [string, string][] = [
  ["cli", "cli"],
  ["cli-publish", "cli"],
  ["realtime", "realtime"],
  ["storage", "storage"],
  ["npm", "npm"],
  ...Object.keys(IMAGES).map((output): [string, string] => [output.replaceAll("_", "-"), output]),
]

describe("release.yml skips what is already published", () => {
  it("asks right after prepare, and outputs a flag for every target", () => {
    expect(needsOf("published")).toEqual(["prepare"])
    for (const [, output] of TARGETS) expect(release.jobs["published"]?.outputs).toHaveProperty(output)
  })

  it.each(TARGETS)("gates %s on its %s flag", (job, output) => {
    expect(needsOf(job)).toContain("published")
    expect(release.jobs[job]?.if).toMatch(new RegExp(`needs\\.published\\.outputs\\.${output} (== 'publish'|!= 'done')`))
  })

  // GitHub skips a job whose `needs` chain holds a skipped job unless its `if` uses a status
  // function, so one missing condition would silently drop the rest of a rerun.
  it("lets every later job run past a skipped one, and none past a failed one", () => {
    expect(afterPublished.length).toBeGreaterThan(10)
    for (const name of afterPublished) {
      const condition = release.jobs[name]?.if ?? ""
      expect(condition, name).toContain("!cancelled()")
      expect(condition, name).toContain("!failure()")
    }
  })

  it("pushes every image through the action that keeps an existing tag", () => {
    for (const [output, image] of Object.entries(IMAGES)) {
      const steps = release.jobs[output.replaceAll("_", "-")]?.steps ?? []
      const action = steps.find((step) => step.uses === "./.github/actions/docker-release")
      expect(action?.with?.["image"], output).toBe(image)
      expect(steps.some((step) => step.uses?.startsWith("docker/build-push-action")), output).toBe(false)
    }
  })

  // "Re-run failed jobs" reuses the outputs of the `published` job, however old they are.
  it("asks again at each write of a latest name, rather than passing an earlier answer down", () => {
    const text = workflow("release.yml")
    expect(text).not.toContain("move_latest: ${{ needs.")
    expect(text).not.toContain("MOVE_LATEST")
    expect(text).toContain('release-state.mjs npm-tag "$VERSION"')
    expect(text).toContain("make_latest: ${{ steps.newest.outputs.move_latest }}")
    expect(text).toMatch(/newest="\$\(node scripts\/release-state\.mjs latest "\$VERSION"\)"/)
    expect(release.jobs["verify-homebrew-install"]?.if).toContain("needs.homebrew-formula.outputs.pushed == 'true'")
    expect(workflow("../actions/docker-release/action.yml")).not.toContain("move-latest")
  })
})

describe("the CDN workflows", () => {
  it.each(["cli-publish.yml", "realtime-release.yml", "storage-release.yml"])("%s writes latest.json only through cdn-release.sh", (name) => {
    expect(workflow(name)).not.toMatch(/aws s3 cp [^\n]*latest\.json/)
    expect(workflow(name)).toContain("scripts/cdn-release.sh latest")
  })

  it.each(["cli-publish.yml", "realtime-release.yml", "storage-release.yml", "deno-releases.yml"])(
    "%s asks the bucket through a lookup that can fail",
    (name) => {
      expect(workflow(name)).toMatch(/present="\$\(bash [^\n]*cdn-release\.sh"? published /)
      expect(workflow(name)).not.toContain("checksums.sha256.minisig\" --endpoint-url")
    },
  )

  it("uploads the CLI's signature after the files it covers", () => {
    expect(workflow("cli-publish.yml")).toContain("--recursive --exclude checksums.sha256.minisig")
  })

  it("offers no way to rewrite a published Deno prefix", () => {
    const deno = parsedWorkflow("deno-releases.yml")
    expect(deno.on.workflow_dispatch?.inputs).toBeUndefined()
    expect(workflow("deno-releases.yml")).not.toMatch(/force/i)
  })
})

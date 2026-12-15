import { describe, expect, it } from "vitest"
import { isFinalSiteBuild, isSiteBuildListAnswer, isSiteBuildRow, SITE_BUILD_STATUSES } from "../src/site-builds.js"

describe("site build wire shapes", () => {
  const row = {
    id: "build-1",
    status: "running",
    trigger: "manual",
    sourceSha256: "a".repeat(64),
    createdAt: "2026-12-15T10:00:00Z",
    startedAt: "2026-12-15T10:00:05Z",
    finishedAt: null,
    durationSeconds: null,
    exitCode: null,
    log: "installing\nbuilding\n",
    deploymentVersion: null,
    error: null,
  }

  it("accepts a build row and either list shape", () => {
    expect(isSiteBuildRow(row)).toBe(true)
    expect(isSiteBuildListAnswer([row])).toBe(true)
    expect(isSiteBuildListAnswer({ builds: [row] })).toBe(true)
    expect(isSiteBuildListAnswer({ builds: [{ id: "x" }] })).toBe(false)
  })

  it("knows which statuses are final", () => {
    const final = SITE_BUILD_STATUSES.filter(isFinalSiteBuild)
    expect(final).toEqual(["succeeded", "failed", "cancelled", "superseded"])
  })
})

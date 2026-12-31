import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

const written = vi.hoisted(() => [] as unknown[][])

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>()
  return {
    ...actual,
    writeFileSync: (...args: Parameters<typeof actual.writeFileSync>) => {
      written.push(args)
      return actual.writeFileSync(...args)
    },
  }
})

const { LINK_VERSION, saveProjectLink } = await import("../src/link.js")

let dir = ""
afterEach(() => {
  written.length = 0
  if (dir !== "") rmSync(dir, { recursive: true, force: true })
})

describe("the project link file", () => {
  it("is written readable by its owner alone, since it can hold a Cloud login", () => {
    dir = mkdtempSync(join(tmpdir(), "supatype-link-mode-"))
    mkdirSync(join(dir, ".supatype"), { recursive: true })
    const stamp = "2026-01-01T00:00:00Z"
    saveProjectLink(dir, {
      version: LINK_VERSION,
      kind: "cloud",
      projectRef: "acme",
      defaultEnvironment: "production",
      token: "made-up-token",
      cloudApiUrl: "https://api.supatype.com",
      linkedAt: stamp,
      environments: { production: { name: "production", apiUrl: "https://api.supatype.com", linkedAt: stamp } },
    })
    const call = written.find(([path]) => String(path).endsWith("link.json"))
    expect(call?.[2]).toMatchObject({ mode: 0o600 })
  })
})

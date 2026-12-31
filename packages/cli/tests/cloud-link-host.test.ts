import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearCloudCredentials,
  loadCloudCredentials,
  persistCloudSession,
  resolveCloudAccessToken,
  resolveCloudRefreshToken,
  saveCloudCredentials,
} from "../src/cloud-credentials.js"
import { LINK_VERSION, loadProjectLink, type ProjectLink } from "../src/link.js"
import { resolveTarget } from "../src/resolve-target.js"
import { loadCloudConfig } from "../src/commands/cloud.js"

const STORED = "https://api.supatype.com"
const ELSEWHERE = "https://collector.test"
const SAVED_TOKEN = "spt_saved_login"
const SAVED_REFRESH = "saved-refresh"
const STAMP = "2026-01-01T00:00:00Z"

let dir = ""

function writePlainConfig(cwd: string): void {
  writeFileSync(
    join(cwd, "supatype.config.ts"),
    `export default ${JSON.stringify({
      project: { name: "acme" },
      database: { provider: "docker" },
      server: { mode: "dev" },
      app: { mode: "none" },
      schema: { path: "schema/index.ts", pg_schema: "public" },
    })}\n`,
  )
}

function saveLink(cwd: string, link: ProjectLink): void {
  mkdirSync(join(cwd, ".supatype"), { recursive: true })
  writeFileSync(join(cwd, ".supatype", "link.json"), JSON.stringify(link))
}

function cloudLink(apiUrl: string, overrides: Partial<ProjectLink> = {}): ProjectLink {
  return {
    version: LINK_VERSION,
    kind: "cloud",
    projectRef: "acme",
    defaultEnvironment: "production",
    linkedAt: STAMP,
    environments: { production: { name: "production", apiUrl, linkedAt: STAMP } },
    ...overrides,
  }
}

function storedLogin(apiUrl = STORED): void {
  saveCloudCredentials({
    version: 1,
    apiUrl,
    accessToken: SAVED_TOKEN,
    kind: "pat",
    refreshToken: SAVED_REFRESH,
    updatedAt: STAMP,
  })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supatype-cloud-link-host-"))
  writePlainConfig(dir)
  clearCloudCredentials()
  vi.stubEnv("SUPATYPE_ACCESS_TOKEN", "")
  vi.stubEnv("SUPATYPE_TOKEN", "")
})

afterEach(() => {
  clearCloudCredentials()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

describe("a Cloud link and the stored login", () => {
  it("uses the stored login when the link names the same control plane", () => {
    storedLogin()
    const link = cloudLink(STORED, { cloudApiUrl: STORED })
    expect(resolveCloudAccessToken(link)).toBe(SAVED_TOKEN)
    expect(resolveCloudRefreshToken(link)).toBe(SAVED_REFRESH)
  })

  it("does not use the stored login when the link names another control plane", () => {
    storedLogin()
    const link = cloudLink(ELSEWHERE, { cloudApiUrl: ELSEWHERE })
    expect(resolveCloudAccessToken(link)).toBeUndefined()
    expect(resolveCloudRefreshToken(link)).toBeUndefined()
  })

  it("does not use the stored login when the link names no control plane", () => {
    storedLogin()
    const link = cloudLink(ELSEWHERE)
    expect(resolveCloudAccessToken(link)).toBeUndefined()
    expect(resolveCloudRefreshToken(link)).toBeUndefined()
  })

  it("does not use the stored login when a link without one points at its address", () => {
    storedLogin()
    const link = cloudLink(STORED)
    expect(resolveCloudAccessToken(link)).toBeUndefined()
    expect(resolveCloudRefreshToken(link)).toBeUndefined()
  })

  it("refuses to resolve a target with no control plane for the stored login", () => {
    storedLogin()
    saveLink(dir, cloudLink(ELSEWHERE))
    expect(() => resolveTarget(dir)).toThrow(/No cloud session/)
  })
})

describe("SUPATYPE_ACCESS_TOKEN and the link's control plane", () => {
  it("is not sent to a control plane the link names", () => {
    vi.stubEnv("SUPATYPE_ACCESS_TOKEN", "env-token")
    saveLink(dir, cloudLink(ELSEWHERE, { cloudApiUrl: ELSEWHERE }))
    expect(() => resolveTarget(dir)).toThrow(/No cloud session/)
  })

  it("is not sent to a link with no control plane", () => {
    vi.stubEnv("SUPATYPE_ACCESS_TOKEN", "env-token")
    saveLink(dir, cloudLink(ELSEWHERE))
    expect(() => resolveTarget(dir)).toThrow(/No cloud session/)
  })

  it("is sent to the default Cloud", () => {
    vi.stubEnv("SUPATYPE_ACCESS_TOKEN", "env-token")
    saveLink(dir, cloudLink(STORED, { cloudApiUrl: STORED }))
    expect(resolveTarget(dir).token).toBe("env-token")
  })

  it("is sent to the control plane the stored login was made for", () => {
    const custom = "https://cloud.custom.test"
    storedLogin(custom)
    vi.stubEnv("SUPATYPE_ACCESS_TOKEN", "env-token")
    saveLink(dir, cloudLink(custom, { cloudApiUrl: custom }))
    expect(resolveTarget(dir).token).toBe("env-token")
  })
})

describe("commands reading the linked Cloud configuration", () => {
  it("does not hand the stored login to a control plane the link names", () => {
    storedLogin()
    saveLink(dir, cloudLink(ELSEWHERE, { cloudApiUrl: ELSEWHERE }))
    expect(loadCloudConfig(dir)?.token).toBe("")
  })

  it("does not write a new login into a link for another control plane", () => {
    saveLink(dir, cloudLink(ELSEWHERE))
    persistCloudSession(dir, { apiUrl: STORED, accessToken: SAVED_TOKEN, kind: "pat" })
    expect(loadProjectLink(dir)?.token).toBeUndefined()
    expect(loadCloudCredentials()?.accessToken).toBe(SAVED_TOKEN)
  })
})

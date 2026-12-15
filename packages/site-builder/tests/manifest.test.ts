import { describe, expect, it } from "vitest"
import { isServiceRoleName, parseManifest, secretNameProblem } from "../src/manifest.js"

const VALID = {
  build: {
    framework: "vite",
    packageManager: "pnpm",
    buildCommand: "vite build",
    outputDirectory: "dist",
    directory: ".",
    spa: true,
  },
  apiUrl: "https://api.example.com",
  anonKey: "anon-key",
  publicEnv: { MAPS_KEY: "public" },
  secrets: ["CMS_TOKEN"],
}

describe("parseManifest", () => {
  it("reads the full build manifest contract", () => {
    expect(parseManifest(VALID)).toEqual({
      build: VALID.build,
      apiUrl: "https://api.example.com",
      anonKey: "anon-key",
      publicEnv: { MAPS_KEY: "public" },
      secrets: ["CMS_TOKEN"],
    })
  })

  it("defaults a manifest with no build settings, public values or secrets", () => {
    expect(parseManifest({})).toEqual({ build: {}, publicEnv: {}, secrets: [] })
  })

  it("reads the Cloud sourceParts and uploadUrl fields", () => {
    expect(parseManifest({ ...VALID, sourceParts: 3, uploadUrl: "https://api.example.com/projects/ref/site/builds/id/output" })).toMatchObject({
      sourceParts: 3,
      uploadUrl: "https://api.example.com/projects/ref/site/builds/id/output",
    })
    expect(() => parseManifest({ sourceParts: 0 })).toThrow("sourceParts")
    expect(() => parseManifest({ sourceParts: 1.5 })).toThrow("sourceParts")
    expect(() => parseManifest({ uploadUrl: "" })).toThrow("uploadUrl")
  })

  it("refuses malformed fields by name without echoing values", () => {
    expect(() => parseManifest({ build: { framework: "" } })).toThrow("build.framework")
    expect(() => parseManifest({ build: { packageManager: "zip" } })).toThrow("build must be an object")
    expect(() => parseManifest({ build: { spa: "yes" } })).toThrow("build must be an object")
    expect(() => parseManifest({ publicEnv: { KEY: 2 } })).toThrow("publicEnv")
    expect(() => parseManifest({ secrets: "CMS_TOKEN" })).toThrow("secrets")
    expect(() => parseManifest({ secrets: ["CMS_TOKEN", "CMS_TOKEN"] })).toThrow("listed twice")
    expect(() => parseManifest([])).toThrow("not a JSON object")
  })

  it("refuses reserved, service role and malformed secret names", () => {
    expect(() => parseManifest({ secrets: ["SUPATYPE_URL"] })).toThrow("SUPATYPE_")
    expect(() => parseManifest({ secrets: ["SUPATYPE_SECRET"] })).toThrow("SUPATYPE_")
    expect(() => parseManifest({ secrets: ["SERVICE_ROLE_KEY"] })).toThrow("service role")
    expect(() => parseManifest({ secrets: ["bad-name"] })).toThrow("valid build secret name")
    expect(secretNameProblem("CMS_TOKEN")).toBeUndefined()
  })

  it("recognises service role names across spellings", () => {
    for (const name of ["SERVICE_ROLE_KEY", "SERVICE_ROLE", "SUPABASE_SERVICE_ROLE_KEY", "service_role_key"]) {
      expect(isServiceRoleName(name), name).toBe(true)
    }
    expect(isServiceRoleName("CMS_TOKEN")).toBe(false)
  })
})

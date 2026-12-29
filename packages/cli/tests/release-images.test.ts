/**
 * Every Supatype image a stack runs is the one the CLI release was tested with, never `:latest`.
 *
 * `:latest` moved under a stack that had not changed, and a machine holding an old `:latest` ran it
 * without pulling: `supatype dev` ran a month-old local server that way. Now the engine, server and
 * Postgres come from release/images.json (the pins the release train tested), and the five images
 * built in this repository carry the CLI's own version. A build that is not a release has no images
 * of its own version, so it runs `:latest` for those five and still the exact pins for the rest.
 */
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { execFileSync } from "node:child_process"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SERVER_MIN_FOR_WORKER_SECRET } from "../src/worker-secret-floor.js"
import { PINNED_IMAGES } from "../src/generated/release-images.js"
import { defaultComponentVersion, isReleaseVersion, KONG_IMAGE, postgresReleaseVersion, postgresTagMajor, RELEASE_IMAGES, releaseImages, VALKEY_IMAGE } from "../src/release-images.js"
import { renderSelfHostCompose, schemaEngineImageForPush } from "../src/self-host-compose.js"
import { currentPostgresMajor, resolveVersionFor, setPostgresMajor } from "../src/binary-cache.js"
import * as engineFloors from "../src/engine-floor.js"
import { DEFAULT_POSTGRES_MAJOR } from "../src/components.js"
import { projectConfig } from "./support/project-config.js"

const REPO_ROOT = resolve(import.meta.dirname, "../../..")
const { compareVersions } = engineFloors

afterEach(() => {
  vi.unstubAllGlobals()
  setPostgresMajor(DEFAULT_POSTGRES_MAJOR)
})

describe("release/images.json", () => {
  it("is what the CLI was generated from", () => {
    const pins: unknown = JSON.parse(readFileSync(join(REPO_ROOT, "release", "images.json"), "utf8"))
    expect(pins).toEqual(PINNED_IMAGES)
  })

  // Fails until the server release that signs its calls to the worker is pinned here: the worker built from
  // this tree refuses hooks from any older one, so this tree must not be released before it.
  it("pins a server that signs its calls to the functions worker", () => {
    expect(compareVersions(PINNED_IMAGES.server.tag, SERVER_MIN_FOR_WORKER_SECRET)).toBeGreaterThanOrEqual(0)
  })
})

describe("postgresReleaseVersion()", () => {
  it("splits a product image tag back into the release version the CDN names", () => {
    expect(postgresReleaseVersion("17-20.0.0")).toBe("20.0.0")
  })

  it("leaves a legacy release tag alone, because it named its image directly", () => {
    expect(postgresReleaseVersion("17.2.21")).toBe("17.2.21")
  })

  it("keeps a prerelease suffix, which is part of the version the CDN names", () => {
    expect(postgresReleaseVersion("17-20.0.0-rc.1")).toBe("20.0.0-rc.1")
  })
})

describe("postgresTagMajor()", () => {
  it("reads the major a product-line image tag carries", () => {
    expect(postgresTagMajor("18-20.0.0")).toBe("18")
  })

  it("says nothing for a tag that is the version alone", () => {
    expect(postgresTagMajor("17.2.21")).toBeUndefined()
  })
})

describe("releaseImages()", () => {
  it("runs every in-repo image at the release's own version", () => {
    expect(releaseImages("0.7.0")).toEqual({
      engine: `supatype/schema-engine:${PINNED_IMAGES.engine.tag}`,
      server: `supatype/server:${PINNED_IMAGES.server.tag}`,
      postgres: `supatype/postgres:${PINNED_IMAGES.postgres.tag}`,
      studio: "supatype/studio:0.7.0",
      storage: "supatype/storage:0.7.0",
      realtime: "supatype/realtime:0.7.0",
      "functions-worker": "supatype/functions-worker:0.7.0",
      "control-plane": "supatype/control-plane:0.7.0",
    })
  })

  it("runs a prerelease's own images, which the release workflow publishes", () => {
    expect(releaseImages("0.8.0-rc.1").studio).toBe("supatype/studio:0.8.0-rc.1")
  })

  it.each(["", "0.8.0-dev.3", "0.8.0-local", "0.0.0-dev+abc123"])(
    "runs :latest for the in-repo images of a build that is not a release (%j), and exact pins for the rest",
    (version) => {
      const images = releaseImages(version)
      expect(images.studio).toBe("supatype/studio:latest")
      expect(images["control-plane"]).toBe("supatype/control-plane:latest")
      expect(images.server).toBe(`supatype/server:${PINNED_IMAGES.server.tag}`)
      expect(images.postgres).toBe(`supatype/postgres:${PINNED_IMAGES.postgres.tag}`)
      expect(images.engine).toBe(`supatype/schema-engine:${PINNED_IMAGES.engine.tag}`)
      expect(isReleaseVersion(version)).toBe(false)
    },
  )
})

describe("the compose file", () => {
  const compose = renderSelfHostCompose(projectConfig({ project: { name: "pins" }, database: { provider: "docker" } }))

  it.each([
    ["SUPATYPE_ENGINE_IMAGE", RELEASE_IMAGES.engine],
    ["SUPATYPE_POSTGRES_IMAGE", RELEASE_IMAGES.postgres],
    ["SUPATYPE_STUDIO_IMAGE", RELEASE_IMAGES.studio],
    ["SUPATYPE_STORAGE_IMAGE", RELEASE_IMAGES.storage],
    ["SUPATYPE_REALTIME_IMAGE", RELEASE_IMAGES.realtime],
    ["SUPATYPE_FUNCTIONS_WORKER_IMAGE", RELEASE_IMAGES["functions-worker"]],
    ["SUPATYPE_CONTROL_PLANE_IMAGE", RELEASE_IMAGES["control-plane"]],
  ])("defaults %s to the release's image", (key, image) => {
    expect(compose).toContain(`\${${key}:-${image}}`)
  })

  it("defaults the server to the pinned release, under both of its variables", () => {
    expect(compose).toContain(`\${SUPATYPE_SERVER_IMAGE:-\${SUPATYPE_AUTH_IMAGE:-${RELEASE_IMAGES.server}}}`)
  })

  it("runs no image without an exact version: a tag with its digest, or a release's own", () => {
    const withValkey = renderSelfHostCompose(
      projectConfig({ project: { name: "pins" }, database: { provider: "docker" }, cache: { provider: "valkey" } }),
    )
    const pinnedByRelease = new Set<string>([RELEASE_IMAGES.engine, RELEASE_IMAGES.server, RELEASE_IMAGES.postgres])
    const inRepo = new Set<string>(
      (["studio", "storage", "realtime", "functions-worker", "control-plane"] as const).map((name) => RELEASE_IMAGES[name]),
    )
    const refs = [...withValkey.matchAll(/^\s+image: (.+)$/gm)].map((match) =>
      (match[1]?.split(":-").pop() ?? "").replace(/\}+$/, ""),
    )
    expect(refs).toEqual(expect.arrayContaining([KONG_IMAGE, VALKEY_IMAGE]))
    // The in-repo images are `:latest` in an unstamped source build, and nothing else is.
    const loose = refs.filter(
      (ref) => !/^\S+:v?\d\S*@sha256:[0-9a-f]{64}$/.test(ref) && !pinnedByRelease.has(ref) && !inRepo.has(ref),
    )
    expect(loose).toEqual([])
  })

  it("pins Kong and Valkey by version and digest, each overridable from .env", () => {
    expect(KONG_IMAGE).toMatch(/^kong:3\.6\.\d+@sha256:[0-9a-f]{64}$/)
    expect(VALKEY_IMAGE).toMatch(/^valkey\/valkey:8\.\d+\.\d+-alpine@sha256:[0-9a-f]{64}$/)
    expect(compose).toContain(`image: \${SUPATYPE_KONG_IMAGE:-${KONG_IMAGE}}`)
  })

  it("never runs the engine, server or Postgres at :latest", () => {
    expect(compose).not.toMatch(/supatype\/(schema-engine|server|postgres):latest/)
  })
})

describe("what runs when the project names no version", () => {
  it("pushes with the pinned engine image, without asking the CDN", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error("no network in this test")))
    const image = await schemaEngineImageForPush(projectConfig(), REPO_ROOT, {})
    expect(image).toBe(RELEASE_IMAGES.engine)
  })

  it.each([
    ["engine", PINNED_IMAGES.engine.tag.replace(/^v/, "")],
    ["server", PINNED_IMAGES.server.tag.replace(/^v/, "")],
    ["postgres", postgresReleaseVersion(PINNED_IMAGES.postgres.tag)],
  ] as const)("downloads the pinned %s binary, without asking the CDN", async (component, version) => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error("no network in this test")))
    await expect(resolveVersionFor(component, projectConfig())).resolves.toBe(version)
  })

  it("downloads realtime at the release's own version, and asks the CDN only for a build that is not one", () => {
    expect(defaultComponentVersion("realtime", "0.7.0")).toBe("0.7.0")
    expect(defaultComponentVersion("realtime", "")).toBeUndefined()
    expect(defaultComponentVersion("deno", "0.7.0")).toBeUndefined()
  })

  it("downloads the release a prefixed postgres pin names, not the image tag", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error("no network in this test")))
    const config = projectConfig({ versions: { postgres: "17-20.0.0" } })
    await expect(resolveVersionFor("postgres", config)).resolves.toBe("20.0.0")
  })

  it("names the postgres archive after the major its own pin states", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error("no network in this test")))
    const config = projectConfig({ versions: { postgres: "18-20.0.0" } })
    await resolveVersionFor("postgres", config)
    expect(currentPostgresMajor()).toBe("18")
  })
})

/**
 * The fixes a release relies on live in the engine and the server, so a pin left behind ships the
 * CLI without them. 0.9.0 pinned engine v0.8.0 and server v2.2.2: `Default<JSON<T>, ...>` created
 * no column default, `In<..., Rows<...>>` rules gave `anon` no grant, a blank-email signup was
 * answered as an anonymous sign-in, and a missing asset was served as the app shell.
 */
describe("the pins carry the fixes this CLI relies on", () => {
  it("runs an engine with JSON defaults and anon grants for Rows rules (schema-engine v0.9.0)", () => {
    expect(compareVersions(PINNED_IMAGES.engine.tag, "0.9.0")).toBeGreaterThanOrEqual(0)
  })

  it("runs an engine at or above every floor the CLI checks a pinned project against", () => {
    const floors = Object.entries(engineFloors).filter(([name]) => name.startsWith("ENGINE_MIN_"))
    expect(floors.length).toBeGreaterThan(0)
    for (const [name, floor] of floors) {
      expect(compareVersions(PINNED_IMAGES.engine.tag, String(floor)), name).toBeGreaterThanOrEqual(0)
    }
  })

  it("reads the same highest floor from the source for the release gate (pin.sh --release-only)", () => {
    const floors = Object.entries(engineFloors).filter(([name]) => name.startsWith("ENGINE_MIN_")).map(([, floor]) => String(floor))
    const printed = execFileSync(process.execPath, [join(REPO_ROOT, "scripts/release-images.mjs"), "engine-floor"], { encoding: "utf8" }).trim()
    expect(printed).toBe(floors.sort(compareVersions).at(-1))
  })

  it("runs a server with the signup and static hosting fixes (server v2.3.0)", () => {
    expect(compareVersions(PINNED_IMAGES.server.tag, "2.3.0")).toBeGreaterThanOrEqual(0)
  })
})

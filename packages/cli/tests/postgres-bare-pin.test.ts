/**
 * From product version 20.0.0 a supatype/postgres image tag is `<pg-major>-<version>`, and the CDN
 * names the release by its version alone. A pin of the bare version (`20.6.2`) was read as an image
 * tag: it ran `supatype/postgres:20.6.2`, then `20-latest`, and neither exists. A bare product
 * version names no PostgreSQL major, so it takes the default one; a version from before the product
 * line names its own.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { currentPostgresMajor, resolveVersionFor, setPostgresMajor } from "../src/binary-cache.js"
import { DEFAULT_POSTGRES_MAJOR } from "../src/components.js"
import { resolvePostgresImage, type PostgresTagCheck } from "../src/postgres-image.js"
import { projectConfig } from "./support/project-config.js"

const PUBLISHED = new Set(["17.2.9", "17-20.6.2", "18-20.6.2"])
const registry: PostgresTagCheck = (ref) => (PUBLISHED.has(ref.slice(ref.lastIndexOf(":") + 1)) ? "published" : "missing")
const pinned = (postgres: string) => projectConfig({ versions: { postgres } })

afterEach(() => {
  vi.unstubAllGlobals()
  setPostgresMajor(DEFAULT_POSTGRES_MAJOR)
})

describe("the image a bare product version runs", () => {
  it.each(["20.6.2", "v20.6.2"])("is the default major's tag for %s", (pin) => {
    const image = resolvePostgresImage(pinned(pin), registry)
    expect(image).toEqual({ ref: `supatype/postgres:${DEFAULT_POSTGRES_MAJOR}-20.6.2`, keyspace: true, keyspaceAuth: true })
  })

  it("falls back to the default major's latest, and says so, when the release is not published", () => {
    const image = resolvePostgresImage(pinned("20.6.99"), registry)
    expect(image.ref).toBe(`supatype/postgres:${DEFAULT_POSTGRES_MAJOR}-latest`)
    expect(image.warning).toContain(`supatype/postgres:${DEFAULT_POSTGRES_MAJOR}-20.6.99 is not published`)
  })

  it.each(["20", "20.6"])("never names a 20-latest image for %s", (pin) => {
    expect(resolvePostgresImage(pinned(pin), registry).ref).toBe(`supatype/postgres:${DEFAULT_POSTGRES_MAJOR}-latest`)
  })

  it("leaves a version from before the product line as it was", () => {
    expect(resolvePostgresImage(pinned("17.2.9"), registry).ref).toBe("supatype/postgres:17.2.9")
    expect(resolvePostgresImage(pinned("17.2.99"), registry).ref).toBe("supatype/postgres:17-latest")
  })
})

describe("the native archive a pin names is for the same major as its image", () => {
  const offline = () => vi.stubGlobal("fetch", () => Promise.reject(new Error("no network in this test")))

  it.each([
    ["17.2.9", "17.2.9", "17"],
    ["17-20.6.2", "20.6.2", "17"],
    ["20.6.2", "20.6.2", DEFAULT_POSTGRES_MAJOR],
  ])("reads %s as release %s for PostgreSQL %s", async (pin, version, major) => {
    offline()
    setPostgresMajor("16")
    await expect(resolveVersionFor("postgres", pinned(pin))).resolves.toBe(version)
    expect(currentPostgresMajor()).toBe(major)
  })
})

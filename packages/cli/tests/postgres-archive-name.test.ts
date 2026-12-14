/**
 * The PostgreSQL major a postgres archive is named by comes from `postgres/latest.json`, never from
 * the release version: a product release `20.0.0` ships a `17` archive, and splitting the version
 * asked the CDN for `supatype-pg-20-...`, which does not exist.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  DEFAULT_POSTGRES_MAJOR,
  currentPostgresMajor,
  fetchLatestVersion,
  pgMajorFromLatestJson,
  postgresArchiveName,
  setPostgresMajor,
} from "../src/binary-cache.js"

const LINUX = { os: "linux", arch: "amd64" } as const

afterEach(() => {
  setPostgresMajor(DEFAULT_POSTGRES_MAJOR)
  vi.unstubAllGlobals()
})

describe("postgresArchiveName", () => {
  it("names the archive after the PostgreSQL major, not the release version", () => {
    expect(postgresArchiveName("17", LINUX)).toBe("supatype-pg-17-linux-amd64.tar.gz")
  })

  it("uses .zip on Windows, as every other postgres archive does", () => {
    expect(postgresArchiveName("17", { os: "windows", arch: "amd64" })).toBe(
      "supatype-pg-17-windows-amd64.zip",
    )
  })
})

describe("pgMajorFromLatestJson", () => {
  it("reads pg_major from a product release's latest.json", () => {
    expect(pgMajorFromLatestJson({ version: "20.0.0", pg_major: 17 })).toBe("17")
    expect(pgMajorFromLatestJson({ version: "20.0.0", pg_major: "18" })).toBe("18")
  })

  it("falls back to the default when the field is absent, so older releases keep working", () => {
    expect(pgMajorFromLatestJson({ version: "17.2.22" })).toBe(DEFAULT_POSTGRES_MAJOR)
  })

  it("never reads the major out of the version, even when it looks like one", () => {
    expect(pgMajorFromLatestJson({ version: "20.0.0" })).not.toBe("20")
  })
})

describe("fetchLatestVersion", () => {
  it("takes the major from postgres/latest.json and leaves the other components alone", async () => {
    vi.stubGlobal("fetch", async (input: string | URL) => {
      const body = String(input).includes("/postgres/")
        ? '{"version":"20.0.0","pg_major":18}'
        : '{"version":"1.2.3"}'
      return new Response(body, { status: 200 })
    })

    await expect(fetchLatestVersion("engine")).resolves.toBe("1.2.3")
    expect(currentPostgresMajor()).toBe(DEFAULT_POSTGRES_MAJOR)

    await expect(fetchLatestVersion("postgres")).resolves.toBe("20.0.0")
    expect(currentPostgresMajor()).toBe("18")
  })
})

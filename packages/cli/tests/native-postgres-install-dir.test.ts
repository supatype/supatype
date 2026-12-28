/**
 * Native `dev` unpacked Postgres into `pg-<version>`. One release is built for two majors
 * (`17-20.6.2`, `18-20.6.2`), so two such projects on one machine shared a folder, and the second
 * ran the first's binaries against its own data directory.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { projectConfig } from "./support/project-config.js"

const state = vi.hoisted(() => ({ cache: "", extracted: [] as string[] }))

vi.mock("../src/binary-cache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/binary-cache.js")>()),
  cachePath: (_component: string, version: string) => join(state.cache, version),
  currentPlatform: () => ({ os: "linux", arch: "amd64" }),
  download: async () => ({ path: "", fetched: true }),
}))
vi.mock("../src/archive-extract.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/archive-extract.js")>()),
  extractArchive: (_archive: string, dir: string) => state.extracted.push(dir),
}))
// A fake build says which major it is in the file its pg_ctl is.
vi.mock("../src/postgres-ctl.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/postgres-ctl.js")>()),
  pgBuild: (binDir: string) => ({ major: Number(readFileSync(join(binDir, "pg_ctl"), "utf8")) || null, icu: true }),
}))

const { resolvePgBinDir } = await import("../src/commands/dev.js")

/** An unpacked build of `major` in `folder` of the 20.6.2 cache. */
function unpacked(folder: string, major: string): string {
  const pgCtl = join(state.cache, "20.6.2", folder, "bin", "pg_ctl")
  mkdirSync(dirname(pgCtl), { recursive: true })
  writeFileSync(pgCtl, major)
  return dirname(pgCtl)
}

const binDirFor = (pin: string): Promise<string> => resolvePgBinDir(projectConfig({ versions: { postgres: pin } }))
const folder = (name: string): string => join(state.cache, "20.6.2", name)

beforeEach(() => {
  state.cache = mkdtempSync(join(tmpdir(), "supatype-pg-install-"))
})
afterEach(() => {
  state.extracted.length = 0
  rmSync(state.cache, { recursive: true, force: true })
})

describe("where native Postgres is unpacked", () => {
  it("is a folder naming the major, one for each", async () => {
    await expect(binDirFor("17-20.6.2")).resolves.toBe(join(folder("pg-17-20.6.2"), "bin"))
    await expect(binDirFor("18-20.6.2")).resolves.toBe(join(folder("pg-18-20.6.2"), "bin"))
    expect(state.extracted).toEqual([folder("pg-17-20.6.2"), folder("pg-18-20.6.2")])
  })

  it("is the folder an older CLI unpacked, when its binaries are that major", async () => {
    const old = unpacked("pg-20.6.2", "17")
    await expect(binDirFor("17-20.6.2")).resolves.toBe(old)
    expect(state.extracted).toEqual([])
  })

  it.each(["18", "nothing a build says"])("is not the older folder when its binaries report %s", async (said) => {
    unpacked("pg-20.6.2", said)
    await expect(binDirFor("17-20.6.2")).resolves.toBe(join(folder("pg-17-20.6.2"), "bin"))
    expect(state.extracted).toEqual([folder("pg-17-20.6.2")])
  })

  it("prefers its own folder to the older one", async () => {
    unpacked("pg-20.6.2", "17")
    const own = unpacked("pg-17-20.6.2", "17")
    await expect(binDirFor("17-20.6.2")).resolves.toBe(own)
    expect(state.extracted).toEqual([])
  })
})

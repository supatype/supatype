import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

import {
  ask,
  cdnState,
  download,
  imageState,
  latestFlags,
  latestJson,
  npmTag,
  releasePlan,
  tagReader,
  type Fetcher,
} from "../../../scripts/release-state.mjs"

const TAGS = ["v0.29.0", "v0.30.0", "v0.30.1", "v0.31.0", "v0.31.1", "v0.32.0-rc.1", "vnext"]

/** S3's answer for a missing file in a bucket that does not allow listing: the CDN's "404". */
const missing = (): Response => new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 })

/** A fetcher answering from a table of paths (query strings ignored); anything else is missing. */
function cdn(files: Record<string, string>): Fetcher {
  return async (url) => {
    const body = files[new URL(url).pathname]
    return body === undefined ? missing() : new Response(body)
  }
}

const release = (component: string, version: string): Record<string, string> => ({
  [`/${component}/v${version}/checksums.sha256`]: "abc  one.tar.gz\ndef  two.zip\n",
  [`/${component}/v${version}/checksums.sha256.minisig`]: "sig",
  [`/${component}/v${version}/one.tar.gz`]: "1",
  [`/${component}/v${version}/two.zip`]: "2",
  [`/${component}/latest.json`]: latestJson(component, version, "2026-01-01"),
})

describe("latestFlags", () => {
  it("lets the newest stable release move every name", () => {
    expect(latestFlags("0.31.1", TAGS)).toEqual({ latest: true, minor: true, dockerLatest: true })
  })

  it("keeps an older tag off latest, and on its own X.Y only while it is that line's newest", () => {
    expect(latestFlags("0.30.1", TAGS)).toEqual({ latest: false, minor: true, dockerLatest: false })
    expect(latestFlags("0.30.0", TAGS)).toEqual({ latest: false, minor: false, dockerLatest: false })
  })

  it("never gives a prerelease a name while a stable tag exists", () => {
    expect(latestFlags("0.32.0-rc.1", TAGS)).toEqual({ latest: false, minor: false, dockerLatest: false })
  })

  it("moves Docker latest for the newest prerelease while there is no stable tag", () => {
    const only = ["v0.1.0-alpha.2", "v0.1.0-alpha.10"]
    expect(latestFlags("0.1.0-alpha.10", only).dockerLatest).toBe(true)
    expect(latestFlags("0.1.0-alpha.2", only).dockerLatest).toBe(false)
  })
})

describe("npmTag", () => {
  it("gives latest to the newest stable release only", () => {
    expect(npmTag("0.31.1", TAGS)).toBe("latest")
    expect(npmTag("0.30.1", TAGS)).toBe("backport")
  })

  it.each([["0.32.0-alpha.1", "alpha"], ["0.32.0-beta.1", "beta"], ["0.32.0-rc.1", "next"]])("keeps %s on its channel", (version, tag) => {
    expect(npmTag(version, TAGS)).toBe(tag)
  })
})

describe("ask", () => {
  it("reads S3's AccessDenied and a 404 as answers", async () => {
    expect((await ask(async () => missing(), "https://x/", {}, 0)).ok).toBe(false)
    expect((await ask(async () => new Response("", { status: 404 }), "https://x/", {}, 0)).status).toBe(404)
  })

  it.each([401, 403, 429, 500])("throws on HTTP %i rather than calling it unpublished", async (status) => {
    const refused: Fetcher = async () => new Response("<html>blocked</html>", { status })
    await expect(ask(refused, "https://x/", {}, 0)).rejects.toThrow(`HTTP ${status}`)
  })

  it("retries, then answers", async () => {
    let calls = 0
    const flaky: Fetcher = async () => {
      calls += 1
      if (calls === 1) throw new Error("socket hang up")
      return new Response("ok")
    }
    expect((await ask(flaky, "https://x/", {}, 0)).ok).toBe(true)
  })
})

describe("cdnState", () => {
  it("is done when every file and the pointer are there", async () => {
    expect(await cdnState("cli", "1.0.0", true, cdn(release("cli", "1.0.0")))).toBe("done")
  })

  it("publishes a version the CDN does not have", async () => {
    expect(await cdnState("cli", "1.0.0", true, cdn({}))).toBe("publish")
  })

  it.each(["checksums.sha256.minisig", "two.zip"])("publishes a release missing %s", async (name) => {
    const files = release("cli", "1.0.0")
    delete files[`/cli/v1.0.0/${name}`]
    expect(await cdnState("cli", "1.0.0", true, cdn(files))).toBe("publish")
  })

  it("only moves the pointer when the files are there and latest.json is behind", async () => {
    const files = { ...release("cli", "1.0.0"), "/cli/latest.json": latestJson("cli", "0.9.0", "2026-01-01") }
    expect(await cdnState("cli", "1.0.0", true, cdn(files))).toBe("point")
    expect(await cdnState("cli", "1.0.0", false, cdn(files))).toBe("done")
  })
})

describe("imageState", () => {
  const tags = (table: Record<string, string>) => async (tag: string) => table[tag]
  const newest = { minor: true, dockerLatest: true }

  it("builds a version with no tag, then points the moving tags it may take at it", async () => {
    expect(await imageState("1.2.3", newest, tags({}))).toEqual({ state: "build", retag: ["1.2", "latest"] })
    expect(await imageState("1.2.3", { minor: false, dockerLatest: false }, tags({}))).toEqual({ state: "build", retag: [] })
  })

  it("skips an existing tag whose moving tags already point at it", async () => {
    const all = tags({ "1.2.3": "a", "1.2": "a", latest: "a" })
    expect(await imageState("1.2.3", newest, all)).toEqual({ state: "done", retag: [] })
  })

  it("finishes a push that left latest and X.Y behind, without rebuilding", async () => {
    const half = tags({ "1.2.3": "b", "1.2": "a" })
    expect(await imageState("1.2.3", newest, half)).toEqual({ state: "retag", retag: ["1.2", "latest"] })
  })

  it("leaves the moving tags alone for an older version", async () => {
    const old = tags({ "1.2.3": "a", "1.2": "z", latest: "z" })
    expect(await imageState("1.2.3", { minor: false, dockerLatest: false }, old)).toEqual({ state: "done", retag: [] })
  })
})

describe("tagReader", () => {
  const registry = (status: number): Fetcher => async (url) =>
    url.includes("/token?")
      ? new Response(JSON.stringify({ token: "t" }))
      : new Response(null, { status, headers: status === 200 ? { "docker-content-digest": "sha256:a" } : {} })

  it("gives the digest a tag names, or nothing for a missing one", async () => {
    expect(await (await tagReader("supatype/storage", registry(200), {}))("1.0.0")).toBe("sha256:a")
    expect(await (await tagReader("ghcr.io/supatype/site-build", registry(404), {}))("1.0.0")).toBeUndefined()
  })

  it("fails when the registry gives no token", async () => {
    const refused: Fetcher = async () => new Response("", { status: 404 })
    await expect(tagReader("supatype/storage", refused, {})).rejects.toThrow("no registry token")
  })
})

describe("releasePlan", () => {
  it("reports every target of an unreleased version as still to do", async () => {
    const nothing: Fetcher = async (url) =>
      url.includes("/token?") ? new Response(JSON.stringify({ token: "t" })) : new Response("", { status: 404 })
    const plan = await releasePlan({ version: "0.32.0", tags: TAGS, packages: ["cli"], fetcher: nothing, env: {} })
    expect(plan).toMatchObject({ move_latest: true, cli: "publish", realtime: "publish", storage: "publish", npm: "publish" })
    expect(Object.entries(plan).filter(([name]) => name.startsWith("docker_") && name !== "docker_latest").map(([, v]) => v))
      .toEqual(Array.from({ length: 7 }, () => "build"))
  })
})

describe("download", () => {
  const body = "archive"
  const hash = createHash("sha256").update(body).digest("hex")
  const files = (digest: string) => cdn({
    "/cli/v1.0.0/checksums.sha256": `${digest}  a.tar.gz\n`,
    "/cli/v1.0.0/checksums.sha256.minisig": "sig",
    "/cli/v1.0.0/a.tar.gz": body,
  })

  it("writes what the CDN serves once it matches the manifest, and refuses what does not", async () => {
    const dir = mkdtempSync(join(tmpdir(), "release-state-"))
    try {
      await download("cli", "1.0.0", dir, files(hash))
      expect(readFileSync(join(dir, "a.tar.gz"), "utf8")).toBe(body)
      await expect(download("cli", "1.0.0", dir, files("0".repeat(64)))).rejects.toThrow("does not match")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

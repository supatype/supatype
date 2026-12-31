import { describe, expect, it } from "vitest"
import type { PlatformId } from "../src/binary-cache.js"
import {
  postgrestArchiveMatches,
  postgrestArchiveName,
  postgrestArchiveSha256,
} from "../src/postgrest-release.js"

const RELEASE_ASSETS: Record<string, string> = {
  "postgrest-v14.18-linux-static-x86-64.tar.xz": "98de1c0be7787aea5f5e11a25f303ea0077634d6fc1000b687bfa825fd27d299",
  "postgrest-v14.18-macos-aarch64.tar.xz": "e38374c68b927c565b62eebfd32f7b3ce4fe8801cac41c21565a1ce7dbac85b6",
  "postgrest-v14.18-macos-x86-64.tar.xz": "2209bae7c7d4b4e5b931c24febccbdf9dcfa685112bff1a2a21bbb2cb4e5be13",
  "postgrest-v14.18-ubuntu-aarch64.tar.xz": "960676de3fb8102393adfff7f74d40aa131b52abe0ba63b6a5594c44c3a67569",
  "postgrest-v14.18-windows-x86-64.zip": "f24ca175b34d1ec0f3fc6d4c778f279f70577f6b3784b19aaa321e22bc3959b9",
}

const PLATFORMS: PlatformId[] = [
  { os: "linux", arch: "amd64" },
  { os: "linux", arch: "arm64" },
  { os: "darwin", arch: "amd64" },
  { os: "darwin", arch: "arm64" },
  { os: "windows", arch: "amd64" },
  { os: "windows", arch: "arm64" },
]

describe("PostgREST archive checksums", () => {
  it("pins the published SHA-256 of the archive on every platform", () => {
    for (const platform of PLATFORMS) {
      const name = postgrestArchiveName(platform)
      expect(postgrestArchiveSha256(platform), `${platform.os}/${platform.arch}`).toBe(RELEASE_ASSETS[name])
    }
  })

  it("refuses an archive whose bytes do not hash to the pinned value", () => {
    for (const platform of PLATFORMS) {
      expect(postgrestArchiveMatches(Buffer.from("not the release archive"), platform)).toBe(false)
    }
  })

  it("has no pinned checksum for another version", () => {
    const platform: PlatformId = { os: "linux", arch: "amd64" }
    expect(postgrestArchiveSha256(platform, "14.4")).toBeUndefined()
    expect(postgrestArchiveMatches(Buffer.from("x"), platform, "14.4")).toBe(false)
  })
})

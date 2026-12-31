/**
 * The one PostgREST release every stack runs: the self-host and dev compose image, and the binary
 * native `supatype dev` downloads.
 *
 * The two used to be separate literals and had drifted apart (the image said 12.2.8, the native
 * download 12.2.3). At least 14.4, because earlier releases fail a PATCH or DELETE filtered with
 * `or`/`and` whose `select` leaves out the filtered column (PostgREST#3707), and the fix was never
 * backported to 12 or 13.
 */

import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { PlatformId } from "./binary-cache.js"

/** PostgREST version, as its release tags spell it after the `v`. */
export const POSTGREST_VERSION = "14.18"

/** The multi-arch index digest of `POSTGREST_VERSION`'s image, so a moved tag cannot change what compose runs. */
const POSTGREST_IMAGE_DIGEST = "sha256:c7cd7e265a85b05248abf53f4473fcec7e327c282d0bd0cf60f1551996d09fcf"

/** The Docker image compose runs. */
export const POSTGREST_IMAGE = `postgrest/postgrest:v${POSTGREST_VERSION}@${POSTGREST_IMAGE_DIGEST}`

const POSTGREST_RELEASES = "https://github.com/PostgREST/postgrest/releases/download"

/** SHA-256 of each v14.18 release archive, as the GitHub release lists them. */
const POSTGREST_ARCHIVE_SHA256: Readonly<Record<string, string>> = {
  "postgrest-v14.18-linux-static-x86-64.tar.xz": "98de1c0be7787aea5f5e11a25f303ea0077634d6fc1000b687bfa825fd27d299",
  "postgrest-v14.18-macos-aarch64.tar.xz": "e38374c68b927c565b62eebfd32f7b3ce4fe8801cac41c21565a1ce7dbac85b6",
  "postgrest-v14.18-macos-x86-64.tar.xz": "2209bae7c7d4b4e5b931c24febccbdf9dcfa685112bff1a2a21bbb2cb4e5be13",
  "postgrest-v14.18-ubuntu-aarch64.tar.xz": "960676de3fb8102393adfff7f74d40aa131b52abe0ba63b6a5594c44c3a67569",
  "postgrest-v14.18-windows-x86-64.zip": "f24ca175b34d1ec0f3fc6d4c778f279f70577f6b3784b19aaa321e22bc3959b9",
}

/** The pinned SHA-256 of the release archive for `platform`, or undefined for a version without pins. */
export function postgrestArchiveSha256(platform: PlatformId, version: string = POSTGREST_VERSION): string | undefined {
  return version === POSTGREST_VERSION ? POSTGREST_ARCHIVE_SHA256[postgrestArchiveName(platform, version)] : undefined
}

/** Whether `bytes` are the pinned release archive for `platform`. An unpinned version or platform never matches. */
export function postgrestArchiveMatches(bytes: Uint8Array, platform: PlatformId, version: string = POSTGREST_VERSION): boolean {
  const expected = postgrestArchiveSha256(platform, version)
  if (expected === undefined) return false
  return createHash("sha256").update(bytes).digest("hex") === expected
}

/** Whether the cached archive beside an unpacked binary is the pinned one. */
export function postgrestCachedArchiveMatches(archivePath: string, platform: PlatformId, version: string = POSTGREST_VERSION): boolean {
  try {
    return postgrestArchiveMatches(readFileSync(archivePath), platform, version)
  } catch {
    return false
  }
}

/**
 * The release archive built for `platform`.
 *
 * Spelled the way the 14.x releases name their assets: `x86-64` and `aarch64`, a static Linux
 * build for x86-64 only and an Ubuntu one for aarch64, and no Windows build for arm64, where the
 * x86-64 one runs under emulation.
 */
export function postgrestArchiveName(platform: PlatformId, version: string = POSTGREST_VERSION): string {
  const arch = platform.arch === "arm64" ? "aarch64" : "x86-64"
  const prefix = `postgrest-v${version}`
  if (platform.os === "windows") return `${prefix}-windows-x86-64.zip`
  if (platform.os === "darwin") return `${prefix}-macos-${arch}.tar.xz`
  return platform.arch === "arm64" ? `${prefix}-ubuntu-aarch64.tar.xz` : `${prefix}-linux-static-x86-64.tar.xz`
}

/** Where the archive for `platform` is downloaded from. */
export function postgrestArchiveUrl(platform: PlatformId, version: string = POSTGREST_VERSION): string {
  return `${POSTGREST_RELEASES}/v${version}/${postgrestArchiveName(platform, version)}`
}

/** Written in the cache directory once its archive has been unpacked there. */
const UNPACKED_MARKER = ".unpacked"

/** Records that the archive in `cacheDir` was unpacked, so it is not unpacked again. */
export function markPostgrestUnpacked(cacheDir: string): void {
  writeFileSync(join(cacheDir, UNPACKED_MARKER), "")
}

/** Whether a Windows PostgREST cache has the libpq or OpenSSL DLLs a dynamic build needs beside it. */
function hasWindowsRuntimeDlls(dir: string): boolean {
  return ["libpq.dll", "libpq-5.dll", "libssl-3-x64.dll"].some((dll) => existsSync(join(dir, dll)))
}

/**
 * Whether a cached Windows PostgREST should be unpacked again for the DLLs its archive holds: a
 * cache an older CLI filled with the exe alone. Once per version: an archive with no DLLs in it,
 * as 14.x ships, never leaves any beside the exe, and was unpacked on every start. For a Windows
 * cache only: the caller asks it of nothing else.
 */
export function postgrestRuntimeRepairDue(cacheDir: string, archivePath: string): boolean {
  if (existsSync(join(cacheDir, UNPACKED_MARKER))) return false
  return !hasWindowsRuntimeDlls(cacheDir) && existsSync(archivePath)
}

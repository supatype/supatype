/**
 * Binary cache: manages supatype component binaries.
 *
 * Components: engine, server, postgres, deno, realtime.
 * Cache root: ~/.supatype/cache/{component}/{version}/
 * Override path: config.overrides?.{component} (local build path).
 *
 * Security model:
 *   1. Download checksums.sha256 + checksums.sha256.minisig from CDN.
 *   2. Verify the Ed25519 minisign signature on the checksum file using the
 *      release public key (embedded at publish, overridable via
 *      SUPATYPE_RELEASE_PUBLIC_KEY).
 *   3. Verify SHA256 of the downloaded binary against the signed checksum.
 *   Verification is mandatory and fails closed: if no public key is configured,
 *   the download errors out rather than silently degrading to SHA256-only.
 *   The only escape hatch is the explicit SUPATYPE_ALLOW_UNVERIFIED_DOWNLOADS=1.
 */

import { setTimeout as sleep } from "node:timers/promises"
import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto"
import { isJsonObject } from "@supatype/shared"
import { CdnHttpError, cdnGet, downloadToFile } from "./cdn-fetch.js"
import { errorMessage } from "./error-message.js"
import { readJsonObjectFile } from "./json-file.js"
import { progress } from "./ui/messages.js"
import {
  closeSync,
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { chmod } from "node:fs/promises"
import { basename, dirname, join, resolve, isAbsolute } from "node:path"
import type { SupatypeProjectConfig } from "./project-config.js"
import { loadProjectLink, migrateLegacyLinkFiles } from "./link.js"
import { releasePublicKey } from "./release-public-key.js"
import { cacheRoot } from "./cache-root.js"
import { defaultComponentVersion, postgresPinMajor, postgresReleaseVersion } from "./release-images.js"
import {
  isDownloadInProgress,
  releaseDownloadLock,
  tryAcquireDownloadLock,
  waitForComponentDownload,
} from "./binary-download-lock.js"

/**
 * Set `versions.{engine|server|postgres|deno}: VERSION_PIN_LOCAL` to mean “use `overrides.*` only”
 * without duplicating the path string (Phase 10.7). Requires the matching `overrides` entry.
 */
export const VERSION_PIN_LOCAL = "local"

/** True if `overrides.engine` points at a local engine binary (contributor dev). */
export function hasEngineOverride(config: SupatypeProjectConfig): boolean {
  const path = config.overrides?.engine
  return typeof path === "string" && path.trim() !== ""
}

export function hasStudioOverride(config: SupatypeProjectConfig): boolean {
  const path = config.overrides?.studio
  return typeof path === "string" && path.trim() !== ""
}

/** True if `overrides` contains any non-empty string path (contributor local builds). */
export function hasMeaningfulOverrides(config: SupatypeProjectConfig): boolean {
  const o = config.overrides
  if (!o) return false
  for (const v of Object.values(o)) {
    if (typeof v === "string" && v.trim() !== "") return true
  }
  return false
}

/** Lines for a startup banner, non-empty override paths only. */
export function describeActiveOverrides(config: SupatypeProjectConfig): string[] {
  const o = config.overrides
  if (!o) return []
  const lines: string[] = []
  const add = (label: string, v: string | undefined) => {
    if (typeof v === "string" && v.trim() !== "") {
      lines.push(`  ${label.padEnd(12)} → ${v.trim()}`)
    }
  }
  add("engine", o.engine)
  add("server", o.server)
  add("postgres_dir", o.postgres_dir)
  add("deno", o.deno)
  add("realtime", o.realtime)
  add("storage", o.storage)
  add("studio", o.studio)
  add("postgrest", o.postgrest)
  return lines
}

/**
 * True when this working tree is associated with a remote Supatype Cloud project:
 * `project.ref` or `.supatype/link.json` (cloud kind).
 */
export function isLinkedToCloudProject(cwd: string, config: SupatypeProjectConfig): boolean {
  const ref = config.project.ref
  if (typeof ref === "string" && ref.trim() !== "") return true

  migrateLegacyLinkFiles(cwd)
  const link = loadProjectLink(cwd)
  if (link?.kind === "cloud" && link.projectRef.trim() !== "") return true

  const linkedPath = join(cwd, ".supatype", "linked.json")
  if (existsSync(linkedPath)) {
    const ref = readJsonObjectFile(linkedPath)?.["ref"]
    if (typeof ref === "string" && ref.trim() !== "") return true
  }

  const cloudPath = join(cwd, ".supatype", "cloud.json")
  if (existsSync(cloudPath)) {
    const slug = readJsonObjectFile(cloudPath)?.["projectSlug"]
    if (typeof slug === "string" && slug.trim() !== "") return true
  }

  return false
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type { Component, ComponentVersions } from "./components.js"
export { BINARY_COMPONENTS, DEFAULT_POSTGRES_MAJOR } from "./components.js"
import { BINARY_COMPONENTS, DEFAULT_POSTGRES_MAJOR, type Component, type ComponentVersions } from "./components.js"

export interface PlatformId {
  os: "linux" | "darwin" | "windows"
  arch: "amd64" | "arm64"
}

// ---------------------------------------------------------------------------
// CDN base URL + release signing public key
// ---------------------------------------------------------------------------

const CDN_BASE = "https://releases.supatype.com"

/** Marker written beside a downloaded archive so a pinned version keeps its major across runs. */
const POSTGRES_MAJOR_MARKER = ".pg-major"

let postgresMajor = DEFAULT_POSTGRES_MAJOR

function normalisePostgresMajor(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return String(value)
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (/^\d+$/.test(trimmed)) return trimmed
  }
  return undefined
}

/** Record the resolved major. Invalid values are ignored rather than poisoning later paths. */
export function setPostgresMajor(major: unknown): void {
  const resolved = normalisePostgresMajor(major)
  if (resolved !== undefined) postgresMajor = resolved
}

export function currentPostgresMajor(): string {
  return postgresMajor
}

/**
 * Whether the last `postgres/latest.json` this run read named its PostgreSQL major.
 *
 * A product release states `pg_major` beside its version, and its image tag carries both
 * (`17-20.0.0`). A release from before that line does not, and its image tag is the version itself,
 * so a pin written for it must not gain a prefix it never had.
 */
let latestNamesPostgresMajor = false

export function postgresLatestNamesMajor(): boolean {
  return latestNamesPostgresMajor
}

/**
 * `pg_major` from a `postgres/latest.json` payload, falling back to the default major.
 *
 * A release from before the product line states no `pg_major`; its own first component is the
 * PostgreSQL major and the default is what it was built for, so nothing is read out of the version.
 */
export function pgMajorFromLatestJson(data: Readonly<Record<string, unknown>>): string {
  return normalisePostgresMajor(data["pg_major"]) ?? DEFAULT_POSTGRES_MAJOR
}

/** `supatype-pg-<major>-<os>-<arch>.tar.gz`, `.zip` on Windows. */
export function postgresArchiveName(major: string, platform: PlatformId): string {
  return `supatype-pg-${major}-${platform.os}-${platform.arch}${platform.os === "windows" ? ".zip" : ".tar.gz"}`
}

/** Adopt the major recorded when a pinned postgres version was downloaded, when there is one. */
function adoptCachedPostgresMajor(version: string): void {
  try {
    const marker = join(cachePath("postgres", version), POSTGRES_MAJOR_MARKER)
    if (existsSync(marker)) setPostgresMajor(readFileSync(marker, "utf8"))
  } catch {
    // A missing or unreadable marker falls back to the major already in memory.
  }
}

// Checksums file path (one per version directory, covers all platform binaries).
const checksumsDirPath = (component: Component, version: string): string =>
  `/${component}/v${version}/checksums.sha256`

// ---------------------------------------------------------------------------
// Cache paths
// ---------------------------------------------------------------------------

export { cacheRoot }

export function cachePath(component: Component, version: string): string {
  return join(cacheRoot(), component, version)
}

export function cachedBinaryPath(component: Component, version: string, platform: PlatformId): string {
  return join(cachePath(component, version), binaryName(component, version, platform))
}

/**
 * The version of a binary in the cache, read from its path (`<cache>/<component>/<version>/<file>`),
 * or undefined for one elsewhere, such as an override. No lookup: the binary in hand is what runs.
 */
export function cachedVersionOf(component: Component, binPath: string): string | undefined {
  const versionDir = dirname(binPath)
  return dirname(versionDir) === join(cacheRoot(), component) ? basename(versionDir) : undefined
}

/** True when the platform binary for `version` is present and passes format checks. */
export function isCachedBinaryReady(
  component: Component,
  version: string,
  platform: PlatformId = currentPlatform(),
): boolean {
  const destPath = cachedBinaryPath(component, version, platform)
  return existsSync(destPath) && cachedArtifactLooksValid(component, destPath)
}

function binaryName(component: Component, version: string, platform: PlatformId): string {
  const win = platform.os === "windows"
  switch (component) {
    case "engine":   return `supatype-engine-${platform.os}-${platform.arch}${win ? ".exe" : ""}`
    case "server":   return `supatype-server-${platform.os}-${platform.arch}${win ? ".exe" : ""}`
    case "postgres": return postgresArchiveName(currentPostgresMajor(), platform)
    case "deno":     return `deno-${platform.os}-${platform.arch}${win ? ".exe" : ""}`
    case "realtime": return `supatype-realtime-${platform.os}-${platform.arch}${win ? ".exe" : ""}`
    case "storage":  return `supatype-storage-${platform.os}-${platform.arch}${win ? ".zip" : ".tar.gz"}`
  }
}

/**
 * Names a published archive may carry, most-canonical first.
 *
 * `supatype-postgres` published the Intel macOS archive as `darwin-x86_64` while every other platform
 * used `amd64`, the spelling the CLI derives from `process.arch === "x64"`. Releases already on the CDN
 * carry the old name, so both are accepted and the *signed* checksums manifest decides which exists.
 * Nothing is guessed: the URL and the hash always come from the same manifest entry.
 */
export function archiveNameCandidates(
  component: Component,
  version: string,
  platform: PlatformId,
): string[] {
  const canonical = binaryName(component, version, platform)
  if (component === "postgres" && platform.os === "darwin" && platform.arch === "amd64") {
    return [canonical, canonical.replace("darwin-amd64", "darwin-x86_64")]
  }
  return [canonical]
}

// ---------------------------------------------------------------------------
// Platform detection
// ---------------------------------------------------------------------------

export function currentPlatform(): PlatformId {
  let os: PlatformId["os"]
  if (process.platform === "darwin") os = "darwin"
  else if (process.platform === "win32") os = "windows"
  else os = "linux"

  const rawArch = process.arch
  let arch: PlatformId["arch"]
  if (rawArch === "arm64") arch = "arm64"
  else if (rawArch === "x64") arch = "amd64"
  else throw new Error(`Unsupported architecture: ${rawArch}`)
  return { os, arch }
}

// ---------------------------------------------------------------------------
// Override validation
// ---------------------------------------------------------------------------

/**
 * Resolve the binary path for a component.
 *
 * Resolution order:
 * 1. config.overrides?.[component]: local build path (must exist). Looked at before any version is
 *    resolved, so an override never needs the CDN: offline, an unpinned project with an override
 *    used to fail looking up `latest`, and the engine client then fell back to whatever was cached.
 * 2. Cached binary at ~/.supatype/cache/{component}/{version}/. Unpinned and offline, the newest
 *    cached version, since `latest` cannot be looked up.
 * 3. Throws, so the caller should call download() first.
 *
 * Hard error if any meaningful `overrides` entry is set while the project is linked to cloud
 * (`project.ref`, `.supatype/cloud.json`, or `.supatype/linked.json`).
 */
export async function resolveBinary(
  component: Component,
  config: SupatypeProjectConfig,
): Promise<string> {
  const cwd = process.cwd()
  if (hasMeaningfulOverrides(config) && isLinkedToCloudProject(cwd, config)) {
    throw new Error(
      "[overrides] cannot be used while this project is linked to Supatype Cloud " +
        "(project.ref, .supatype/cloud.json, or .supatype/linked.json).\n" +
        "Remove overrides from supatype.config.ts / supatype.local.config.ts, or remove the cloud link files / clear project.ref.",
    )
  }

  const overridePath = config.overrides?.[component === "postgres" ? "postgres_dir" : component]

  if (pinnedVersion(component, config) === VERSION_PIN_LOCAL && !overridePath) {
    const key = component === "postgres" ? "postgres_dir" : component
    throw new Error(
      `[versions] versions.${component} is "${VERSION_PIN_LOCAL}" but overrides.${key} is not set. ` +
        `Set overrides.${key} to your local build path, or pin a semver in versions.${component}.`,
    )
  }

  if (overridePath) {
    const normalised = normalisePlatformPath(overridePath)
    let resolvedOverride = isAbsolute(normalised)
      ? normalised
      : resolve(process.cwd(), normalised)

    if (process.platform === "win32" && !/\.\w+$/.test(resolvedOverride) && !existsSync(resolvedOverride)) {
      const withExe = resolvedOverride + ".exe"
      if (existsSync(withExe)) resolvedOverride = withExe
    }

    // On Windows, CreateProcess automatically appends .exe to extensionless paths.
    // If the override binary exists without .exe, copy it to path.exe so it
    // spawns correctly (and takes precedence over any stale .exe at that path).
    if (process.platform === "win32" && !/\.\w+$/.test(resolvedOverride) && existsSync(resolvedOverride)) {
      const withExe = resolvedOverride + ".exe"
      const srcStat = statSync(resolvedOverride)
      const dstStat = existsSync(withExe) ? statSync(withExe) : null
      if (!dstStat || dstStat.size !== srcStat.size || dstStat.mtimeMs < srcStat.mtimeMs) {
        copyFileSync(resolvedOverride, withExe)
      }
      resolvedOverride = withExe
    }

    if (!existsSync(resolvedOverride)) {
      throw new Error(`[overrides] ${component} path does not exist: ${resolvedOverride}`)
    }

    const stat = statSync(resolvedOverride)
    if (!stat.isFile() && !stat.isDirectory()) {
      throw new Error(`[overrides] ${component} path is not a file or directory: ${resolvedOverride}`)
    }

    return resolvedOverride
  }

  const platform = currentPlatform()
  let version: string
  try {
    version = await resolveVersionFor(component, config)
  } catch (err) {
    // Only an unpinned project looks anything up, so this is `latest` being unreachable.
    const cached = newestCachedVersion(component, platform)
    if (cached !== undefined) return cachedBinaryPath(component, cached, platform)
    const reason = errorMessage(err)
    const key = component === "postgres" ? "postgres_dir" : component
    throw new Error(
      `Could not look up the latest ${component} release (${reason}), and no ${component} binary is cached. ` +
        `Connect to the internet and run \`supatype update\`, or pin versions.${component} to a cached ` +
        `release, or set overrides.${key} to a local build.`,
    )
  }
  const binPath = cachedBinaryPath(component, version, platform)

  if (existsSync(binPath)) return binPath

  throw new Error(`${component} v${version} not found in cache. Run: supatype update`)
}

/** The highest version of `component` with a binary for `platform` in the cache, if any. */
export function newestCachedVersion(component: Component, platform: PlatformId): string | undefined {
  let versions: string[]
  try {
    versions = readdirSync(join(cacheRoot(), component))
  } catch {
    return undefined
  }
  const numeric = (v: string): number[] =>
    v.replace(/^v/, "").split("-")[0]!.split(".").map((n) => Number.parseInt(n, 10) || 0)
  const newestFirst = versions.sort((a, b) => {
    const [x, y] = [numeric(a), numeric(b)]
    for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
      const d = (y[i] ?? 0) - (x[i] ?? 0)
      if (d !== 0) return d
    }
    return 0
  })
  return newestFirst.find((v) => existsSync(cachedBinaryPath(component, v, platform)))
}

// ---------------------------------------------------------------------------
// Download + verify
// ---------------------------------------------------------------------------

/**
 * Download a component binary to the cache.
 *
 * Verification order:
 *   1. Fetch checksums.sha256 + checksums.sha256.minisig from CDN.
 *   2. If SUPATYPE_RELEASE_PUBLIC_KEY is set: verify minisign signature.
 *   3. Verify SHA256 of downloaded binary against signed checksum.
 */
/** Download if missing or invalid; return cached path for the given platform. */
export async function ensureCachedBinary(
  component: Component,
  version: string,
  platform: PlatformId,
): Promise<string> {
  return (await download(component, version, platform)).path
}

async function acquireDownloadSlot(
  component: Component,
  version: string,
  platform: PlatformId,
): Promise<void> {
  const isReady = () => isCachedBinaryReady(component, version, platform)

  for (let attempt = 0; attempt < 3; attempt++) {
    if (isReady()) return

    if (tryAcquireDownloadLock(component, version)) return

    if (isDownloadInProgress(component, version)) {
      progress(`${component} v${version} is downloading in another process, waiting...`)
      const outcome = await waitForComponentDownload(component, version, isReady, (c) => {
        progress(`Still waiting for ${c} download...`)
      })
      if (outcome === "ready") return
      if (outcome === "timeout") {
        throw new Error(
          `Timed out waiting for ${component} v${version} download. Run: supatype update`,
        )
      }
      console.warn(
        `[supatype] ${component} v${version} download did not finish in the other process, retrying.`,
      )
      continue
    }

    if (tryAcquireDownloadLock(component, version)) return
  }

  throw new Error(
    `Could not acquire download lock for ${component} v${version}. Run: supatype update`,
  )
}

/** Where a downloaded component is, and whether this call fetched it or found it already there. */
export interface Downloaded {
  path: string
  fetched: boolean
}

export async function download(
  component: Component,
  version: string,
  platform: PlatformId,
): Promise<Downloaded> {
  assertDownloadableVersion(component, version)
  const dir = cachePath(component, version)
  mkdirSync(dir, { recursive: true })

  const destPath = join(dir, binaryName(component, version, platform))
  if (keepCachedArtifact(component, version, destPath)) return { path: destPath, fetched: false }

  await acquireDownloadSlot(component, version, platform)
  // Another process fetched it while this one waited for the lock.
  if (isCachedBinaryReady(component, version, platform)) return { path: destPath, fetched: false }

  progress(`Downloading ${component} v${version} (${platform.os}/${platform.arch})...`)
  const manifest = await fetchLeavingNoEmptyDir(component, version, platform, { dir, destPath })
  if (component === "postgres") {
    // The archive name carries the PostgreSQL major, which the version no longer encodes.
    writeFileSync(join(dir, POSTGRES_MAJOR_MARKER), `${currentPostgresMajor()}\n`)
  }
  if (component === "engine") await saveEngineLicense(manifest, releaseDirUrl(component, version), dir)
  return { path: destPath, fetched: true }
}

/** Refuse `local`, which names an override rather than a release the CDN has. */
function assertDownloadableVersion(component: Component, version: string): void {
  if (version !== VERSION_PIN_LOCAL) return
  throw new Error(
    `cannot download CDN binary when version is "${VERSION_PIN_LOCAL}": set overrides.${component === "postgres" ? "postgres_dir" : component} or pin a semver`,
  )
}

/** {@link fetchIntoCache}, removing the version directory again when the fetch fails. */
async function fetchLeavingNoEmptyDir(
  component: Component,
  version: string,
  platform: PlatformId,
  where: { dir: string; destPath: string },
): Promise<string> {
  try {
    return await fetchIntoCache(component, version, platform, where.destPath)
  } catch (err) {
    // Never leave an empty version directory behind: a stale empty dir makes the next resolve
    // look fine while silently lacking a binary. Only now, with the lock released: its file is in
    // this directory, and removing the directory before it was gone failed every time.
    try { rmdirSync(where.dir) } catch { /* not empty, or already removed */ }
    throw err
  }
}

/** True when `destPath` is a valid cached artifact; an invalid one is deleted for the download to replace. */
function keepCachedArtifact(component: Component, version: string, destPath: string): boolean {
  if (!existsSync(destPath)) return false
  if (cachedArtifactLooksValid(component, destPath)) {
    progress(`${component} v${version} already cached.`)
    return true
  }
  progress(`${component} v${version} cache invalid, re-downloading (${destPath}).`, "warn")
  unlinkSync(destPath)
  return false
}

/**
 * Fetch and verify `destPath`, holding the download lock, and release it whatever happens. On
 * failure no partial binary is left, and the error keeps the one it wraps as its `cause`, so a
 * caller can tell a release it cannot verify ({@link ReleaseVerificationError}) from a CDN it
 * could not reach.
 */
async function fetchIntoCache(component: Component, version: string, platform: PlatformId, destPath: string): Promise<string> {
  const tmpPath = destPath + ".tmp"
  try {
    return await fetchVerifiedArtifact(component, version, platform, destPath, tmpPath)
  } catch (err) {
    try { if (existsSync(destPath)) unlinkSync(destPath) } catch { /* ignore */ }
    throw new Error(`Failed to download ${component} v${version} from ${CDN_BASE}: ${errorMessage(err)}`, { cause: err })
  } finally {
    releaseDownloadLock(component, version)
    if (existsSync(tmpPath)) {
      try { unlinkSync(tmpPath) } catch { /* ignore */ }
    }
  }
}

/**
 * The release directory on the CDN, `<component>/v<version>`: a file is fetched there under the name
 * the manifest gives it, so a release published under a legacy name is found under that name.
 */
function releaseDirUrl(component: Component, version: string): string {
  return `${CDN_BASE}/${component}/v${version}`
}

/**
 * Fetch the signed manifest, then the artifact it names, verify both and install the artifact at
 * `destPath`. Returns the manifest, which lists the release's other files too.
 *
 * The manifest fetch and the download are retried on transient failures; a manifest without this
 * artifact is not, since asking again will not add it.
 */
async function fetchVerifiedArtifact(
  component: Component,
  version: string,
  platform: PlatformId,
  destPath: string,
  tmpPath: string,
): Promise<string> {
  const checksumsUrl = `${CDN_BASE}${checksumsDirPath(component, version)}`
  const manifest = await withRetry(() => fetchVerifiedChecksums(checksumsUrl, `${checksumsUrl}.minisig`))
  const match = extractChecksum(manifest, archiveNameCandidates(component, version, platform))

  const binaryUrl = `${releaseDirUrl(component, version)}/${match.filename}`
  // A partial file left by an earlier run is not ours to resume; the retries below are.
  if (existsSync(tmpPath)) unlinkSync(tmpPath)
  await withRetry(() => downloadToFile(binaryUrl, tmpPath, `${component} ${version}`))
  await verifyChecksum(tmpPath, match.checksum, component)

  writeFileSync(destPath, readFileSync(tmpPath))
  assertArtifactFormat(component, destPath, platform)
  if (process.platform !== "win32" && EXECUTABLE_COMPONENTS.has(component)) {
    await chmod(destPath, 0o755)
  }
  return manifest
}

/** The engine's licence file, as its release publishes it and as it is kept beside the binary. */
const ENGINE_LICENSE_FILE = "LICENSE"

/**
 * Save the engine's LICENSE beside the binary just downloaded, and say once what it is.
 *
 * The engine is BUSL-1.1 and its release publishes the licence in the same signed manifest as the
 * binaries, so it is checked the same way. Never fatal: a release from before the licence was
 * published has none, and the engine it ships is still the engine asked for. That case warns
 * instead, and so does a licence that fails its checksum, which is not saved.
 */
async function saveEngineLicense(manifest: string, releaseUrl: string, dir: string): Promise<void> {
  const target = join(dir, ENGINE_LICENSE_FILE)
  const problem = await fetchEngineLicense(manifest, releaseUrl, target)
  if (problem !== undefined) {
    console.warn(`[supatype] The engine's ${ENGINE_LICENSE_FILE} was not saved: ${problem}. The engine is licensed under BUSL-1.1.`)
    return
  }
  progress(`Supatype engine is licensed under BUSL-1.1; see ${target}`)
}

/** Download and verify the LICENSE into `target`; the reason it could not be, or undefined. */
async function fetchEngineLicense(manifest: string, releaseUrl: string, target: string): Promise<string | undefined> {
  let expected: string
  try {
    expected = extractChecksum(manifest, ENGINE_LICENSE_FILE).checksum
  } catch {
    return "this release does not publish one"
  }
  try {
    const resp = await cdnGet(`${releaseUrl}/${ENGINE_LICENSE_FILE}`)
    if (!resp.ok) return `HTTP ${resp.status} from ${releaseUrl}/${ENGINE_LICENSE_FILE}`
    const body = resp.bytes
    if (createHash("sha256").update(body).digest("hex") !== expected) return "it does not match the signed checksum"
    writeFileSync(target, body)
    return undefined
  } catch (err) {
    return errorMessage(err)
  }
}

/**
 * Fetch a checksums manifest and verify its minisign signature, returning the entry for one of
 * `binaryFilenames`.
 *
 * Exported so the standalone CLI download path enforces the same rule as component downloads.
 * It previously verified nothing at all, which made the CLI stricter about a postgres archive
 * than about overwriting its own executable.
 */
export async function fetchChecksums(
  checksumsUrl: string,
  minisigUrl: string,
  binaryFilenames: string | string[],
): Promise<ChecksumMatch> {
  const text = await withRetry(() => fetchVerifiedChecksums(checksumsUrl, minisigUrl))
  return extractChecksum(text, binaryFilenames)
}

/**
 * A release this CLI cannot verify, for a reason no retry changes: retried, it cost four seconds
 * and three identical messages. `advice` is what to do instead of waiting for the CDN.
 */
export class ReleaseVerificationError extends Error {
  constructor(
    message: string,
    readonly advice: string,
  ) {
    super(message)
    this.name = "ReleaseVerificationError"
  }
}

/**
 * The checksums manifest, its signature verified, as text. One release's manifest covers every file
 * in it, the engine's LICENSE included, so a caller that needs two entries fetches it once.
 */
async function fetchVerifiedChecksums(checksumsUrl: string, minisigUrl: string): Promise<string> {
  const csResp = await cdnGet(checksumsUrl)
  if (!csResp.ok) {
    throw new CdnHttpError(
      `Failed to fetch checksums from ${checksumsUrl}: HTTP ${csResp.status}. Try again in a moment.`,
      csResp.status,
    )
  }
  const checksumsText = csResp.text()

  const pubKey = releasePublicKey()
  if (!pubKey) {
    // Fail closed: a missing public key means we cannot verify authenticity, only
    // integrity (SHA256). Published builds always embed the key, so this only
    // happens in source/contributor builds. Never silently downgrade.
    if (process.env["SUPATYPE_ALLOW_UNVERIFIED_DOWNLOADS"] === "1") {
      console.warn(
        "[supatype] \u26a0  SUPATYPE_ALLOW_UNVERIFIED_DOWNLOADS=1: no minisign public " +
          "key configured; verifying SHA256 only (authenticity NOT checked).",
      )
      return checksumsText
    }
    throw new ReleaseVerificationError(
      "No minisign public key configured, so cannot verify release authenticity.\n" +
        "Published @supatype/cli builds embed the key automatically; if you are building " +
        "from source, set SUPATYPE_RELEASE_PUBLIC_KEY to the release public key, or set " +
        "SUPATYPE_ALLOW_UNVERIFIED_DOWNLOADS=1 to download with SHA256-only verification (unsafe).",
      "Set SUPATYPE_RELEASE_PUBLIC_KEY to the release public key, then run `supatype update` again.",
    )
  }

  // Minisign signature is mandatory when a public key is configured.
  const sigResp = await cdnGet(minisigUrl)
  if (!sigResp.ok) {
    throw new CdnHttpError(
      `Failed to fetch checksum signature from ${minisigUrl}: HTTP ${sigResp.status}\n` +
        "Cannot verify release integrity. Aborting download.",
      sigResp.status,
    )
  }
  const sigText = sigResp.text()
  verifyMinisign(Buffer.from(checksumsText, "utf8"), sigText, pubKey)

  return checksumsText
}

// ---------------------------------------------------------------------------
// Minisign signature verification (pure Node.js, no external deps)
// ---------------------------------------------------------------------------

/**
 * Ed25519 SPKI DER prefix, wraps a raw 32-byte public key into the
 * SubjectPublicKeyInfo structure that Node.js crypto.createPublicKey expects.
 *
 * Breakdown:
 *   30 2a        SEQUENCE (42 bytes)
 *     30 05      SEQUENCE (5 bytes)
 *       06 03    OID (3 bytes)
 *       2b 65 70 OID value: 1.3.101.112 (id-Ed25519)
 *     03 21      BIT STRING (33 bytes)
 *       00       0 unused bits
 *       <32 bytes Ed25519 public key>
 */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex")

/**
 * Verify a minisign signature. Supports both Ed25519 legacy mode ("Ed", over the
 * raw file) and prehashed mode ("ED", over BLAKE2b-512(file)). Throws if invalid.
 */
export function verifyMinisign(fileBytes: Buffer, sigFileContent: string, pubKeyStr: string): void {
  // Parse public key: [2 algo][8 keyId][32 ed25519 key]
  const pkLines = pubKeyStr.trim().split("\n")
  const pkBytes = Buffer.from(pkLines[pkLines.length - 1]!.trim(), "base64")
  if (pkBytes.length < 42) throw new Error("Invalid minisign public key")
  const pkKeyId = pkBytes.subarray(2, 10)
  const pkEd25519 = pkBytes.subarray(10, 42)

  // Parse signature file:
  //   line 0: untrusted comment
  //   line 1: base64 sig bytes: [2 algo][8 keyId][64 Ed25519 sig]
  //   line 2: trusted comment
  //   line 3: base64 global sig (over sig bytes + trusted comment)
  const sigLines = sigFileContent.trim().split("\n")
  if (sigLines.length < 4) throw new Error("Malformed minisign signature file")
  const sigBytes = Buffer.from(sigLines[1]!.trim(), "base64")
  if (sigBytes.length < 74) throw new Error("Invalid minisign signature length")

  const algo = sigBytes.subarray(0, 2)
  const sigKeyId = sigBytes.subarray(2, 10)
  const signature = sigBytes.subarray(10, 74)

  // Both Ed25519 modes are supported:
  //   "Ed" (0x45, 0x64) legacy: signature is over the raw file bytes.
  //   "ED" (0x45, 0x44) prehashed: signature is over BLAKE2b-512(file).
  // Modern minisign (and our release pipeline) default to prehashed mode.
  if (algo[0] !== 0x45 || (algo[1] !== 0x64 && algo[1] !== 0x44)) {
    throw new Error(
      "Unsupported minisign algorithm, expected Ed25519 ('Ed' legacy or 'ED' prehashed).\n" +
        `Got: 0x${algo[0]?.toString(16)}${algo[1]?.toString(16)}`,
    )
  }
  const prehashed = algo[1] === 0x44

  if (!sigKeyId.equals(pkKeyId)) {
    throw new Error(
      "Minisign key ID mismatch: the signature was produced with a different key.\n" +
        "This could indicate a compromised release. Do not proceed.",
    )
  }

  const spkiDer = Buffer.concat([ED25519_SPKI_PREFIX, pkEd25519])
  const keyObject = createPublicKey({ key: spkiDer, format: "der", type: "spki" })

  // Pure Ed25519 (PureEdDSA) verifies over the message directly; for prehashed
  // minisign the "message" is the BLAKE2b-512 digest of the file.
  const signedData = prehashed
    ? createHash("blake2b512").update(fileBytes).digest()
    : fileBytes

  const valid = cryptoVerify(null, signedData, keyObject, signature)
  if (!valid) {
    throw new Error(
      "Minisign signature verification FAILED: the checksum file may have been tampered with.\n" +
        "This could indicate a supply chain attack. Aborting download.",
    )
  }
}

/**
 * Extract the SHA256 hash for `filename` from a checksums.sha256 file.
 * Format: `<hash>  <filename>` (sha256sum output, two spaces), or `<hash> *<filename>` when
 * the publisher used binary mode.
 *
 * Exported so the standalone CLI download path parses the manifest the same way rather than
 * carrying a second implementation.
 */
export function extractChecksum(
  checksumsText: string,
  filenames: string | string[],
): ChecksumMatch {
  const targets = (Array.isArray(filenames) ? filenames : [filenames]).map((f) => basename(f))
  for (const target of targets) {
    for (const line of checksumsText.split("\n")) {
      const parts = line.trim().split(/\s+/)
      if (parts.length >= 2 && parts[1]?.replace(/^\*/, "") === target) {
        return { filename: target, checksum: parts[0]! }
      }
    }
  }
  throw new Error(
    `Checksum not found for ${targets.map((t) => `"${t}"`).join(" or ")} in checksums.sha256.\n` +
      "The checksums file may be from a different release.",
  )
}

/** Which published name matched, and its hash, both from the same signed manifest entry. */
export interface ChecksumMatch {
  filename: string
  checksum: string
}

// ---------------------------------------------------------------------------
// SHA256 verification
// ---------------------------------------------------------------------------

const EXECUTABLE_COMPONENTS = new Set<Component>(["engine", "server", "deno", "realtime"])

/** True when a cached file matches expected format for the current platform. */
function cachedArtifactLooksValid(component: Component, filePath: string): boolean {
  try {
    const st = statSync(filePath)
    if (!st.isFile() || st.size < 64) return false
    assertArtifactFormat(component, filePath, currentPlatform())
    return true
  } catch {
    return false
  }
}

/** Confirm a downloaded/cached artifact matches the expected CDN format (tests, CI). */
export function validateArtifactFormat(
  component: Component,
  filePath: string,
  platform: PlatformId,
): void {
  assertArtifactFormat(component, filePath, platform)
}

/**
 * Per-component CDN artifact shapes:
 *   engine, server, deno, realtime: native executable (ELF / Mach-O / PE)
 *   postgres, storage (unix)      .tar.gz (gzip)
 *   postgres, storage (windows)   .zip
 */
function assertArtifactFormat(
  component: Component,
  filePath: string,
  platform: PlatformId,
): void {
  if (component === "postgres" || component === "storage") {
    assertArchive(filePath, component, platform.os === "windows" ? "zip" : "gzip")
    return
  }
  if (EXECUTABLE_COMPONENTS.has(component)) {
    assertNativeExecutable(filePath, component, platform)
    return
  }
}

/** The first bytes of each archive format a component ships in. */
const ARCHIVE_MAGIC = { gzip: [0x1f, 0x8b], zip: [0x50, 0x4b] } as const

/** Reject HTML/error pages or a corrupt archive on CDN: a .tar.gz, or a .zip for Windows. */
function assertArchive(filePath: string, component: Component, kind: keyof typeof ARCHIVE_MAGIC): void {
  const expected = ARCHIVE_MAGIC[kind]
  const fd = openSync(filePath, "r")
  try {
    const magic = Buffer.alloc(expected.length)
    readSync(fd, magic, 0, expected.length, 0)
    if (expected.some((byte, i) => magic[i] !== byte)) {
      throw new Error(
        `Downloaded ${component} file is not a ${kind} archive (bad magic bytes). ` +
          "The CDN object may be corrupt or cached HTML, so delete ~/.supatype/cache and retry.",
      )
    }
  } finally {
    closeSync(fd)
  }
}

/** Reject HTML/error pages, Go c-archives, or wrong-OS executables on CDN. */
function assertNativeExecutable(
  filePath: string,
  component: Component,
  platform: PlatformId,
): void {
  const fd = openSync(filePath, "r")
  try {
    const magic = Buffer.alloc(4)
    readSync(fd, magic, 0, 4, 0)
    const goCArchive =
      magic[0] === 0x21 && magic[1] === 0x3c && magic[2] === 0x61 && magic[3] === 0x72
    if (goCArchive) {
      throw new Error(
        `Downloaded ${component} file is a Go static archive (c-archive), not an executable. ` +
          "The CDN object may be from a bad release build, so delete ~/.supatype/cache and retry.",
      )
    }
    if (platform.os === "windows") {
      if (magic[0] !== 0x4d || magic[1] !== 0x5a) {
        throw new Error(
          `Downloaded ${component} file is not a Windows PE executable (bad magic bytes). ` +
            "The CDN object may be corrupt or cached HTML, so delete ~/.supatype/cache and retry.",
        )
      }
      return
    }
    if (platform.os === "linux") {
      const elf =
        magic[0] === 0x7f && magic[1] === 0x45 && magic[2] === 0x4c && magic[3] === 0x46
      if (!elf) {
        throw new Error(
          `Downloaded ${component} file is not an ELF executable (bad magic bytes). ` +
            "The CDN object may be corrupt or cached HTML, so delete ~/.supatype/cache and retry.",
        )
      }
      return
    }
    const macho =
      magic.readUInt32BE(0) === 0xfe_ed_fa_ce ||
      magic.readUInt32BE(0) === 0xfe_ed_fa_cf ||
      magic.readUInt32LE(0) === 0xfe_ed_fa_ce ||
      magic.readUInt32LE(0) === 0xfe_ed_fa_cf ||
      magic.readUInt32BE(0) === 0xca_fe_ba_be
    if (!macho) {
      throw new Error(
        `Downloaded ${component} file is not a Mach-O executable (bad magic bytes). ` +
          "The CDN object may be corrupt or cached HTML, so delete ~/.supatype/cache and retry.",
      )
    }
  } finally {
    closeSync(fd)
  }
}

async function verifyChecksum(filePath: string, expected: string, component: Component): Promise<void> {
  const data = readFileSync(filePath)
  const actual = createHash("sha256").update(data).digest("hex")
  if (actual !== expected) {
    throw new Error(
      `Checksum mismatch for ${component}.\n` +
        `  Expected: ${expected}\n` +
        `  Got:      ${actual}`,
    )
  }
}

// ---------------------------------------------------------------------------
// Retry with exponential backoff
// ---------------------------------------------------------------------------

/** SUPATYPE_RETRY_DELAY_MS replaces the 1 s base so tests need not wait. */
function retryBaseMs(): number {
  const raw = process.env["SUPATYPE_RETRY_DELAY_MS"]
  const ms = raw === undefined ? Number.NaN : Number(raw)
  return Number.isFinite(ms) && ms >= 0 ? ms : 1_000
}

export async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn()
    } catch (err) {
      if (i === attempts || err instanceof ReleaseVerificationError) throw err
      const delay = Math.pow(3, i - 1) * retryBaseMs() // 1 s, 3 s, 9 s
      console.error(
        `[supatype] Download attempt ${i}/${attempts} failed: ${asSentence(errorMessage(err))} ` +
          `Retrying in ${delay / 1_000}s...`,
      )
      await sleep(delay)
    }
  }
  throw new Error("unreachable")
}

/** `text` ending in one full stop: download errors already end in one ("...; try again."). */
function asSentence(text: string): string {
  return text.endsWith(".") ? text : `${text}.`
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * On Windows, Git Bash represents paths as /c/Users/..., convert to C:\Users\...
 */
export function normalisePlatformPath(p: string): string {
  let result = p
  if (process.platform === "win32" && /^\/[a-zA-Z]\//.test(result)) {
    result = result
      .replace(/^\/([a-zA-Z])\//, (_, drive: string) => `${drive.toUpperCase()}:\\`)
      .replace(/\//g, "\\")
  }
  if (process.platform === "win32" && !/\.\w+$/.test(result) && !existsSync(result)) {
    const withExe = result + ".exe"
    if (existsSync(withExe)) return withExe
  }
  return result
}

export function pinnedVersion(component: Component, config: SupatypeProjectConfig): string | undefined {
  const version = config.versions?.[component]
  if (typeof version !== "string") return undefined
  const trimmed = version.trim()
  return trimmed === "" ? undefined : trimmed
}

/**
 * Pinned version from config; else the version this CLI release was tested with (the engine, server
 * and Postgres it pins, and a release's own realtime); else, for Deno and a non-release realtime,
 * the CDN's latest. The engine used to come from the CDN's latest too, so a host binary moved under
 * an unchanged CLI and disagreed with the engine image the compose push ran.
 */
export async function resolveVersionFor(
  component: Component,
  config: SupatypeProjectConfig,
): Promise<string> {
  const pinned = pinnedVersion(component, config)
  const resolved = pinned ?? defaultComponentVersion(component) ?? (await fetchLatestVersion(component))
  // A postgres pin is the Docker tag, which may carry its PostgreSQL major; the CDN names the
  // release by its version alone, and so do the archives.
  const version = component === "postgres" ? postgresReleaseVersion(resolved) : resolved
  if (component === "postgres") usePostgresMajorOf(resolved, version)
  return version
}

/**
 * Choose which major's archive `version` means: the one `pin` names, as the Docker image does.
 * A bare product version names none, so it takes the one recorded when it was downloaded, else
 * the default.
 */
function usePostgresMajorOf(pin: string, version: string): void {
  const named = postgresPinMajor(pin)
  setPostgresMajor(named ?? DEFAULT_POSTGRES_MAJOR)
  if (named === undefined) adoptCachedPostgresMajor(version)
}

/** @deprecated Prefer {@link pinnedVersion} or {@link resolveVersionFor}. */
export function versionFor(component: Component, config: SupatypeProjectConfig): string {
  const version = pinnedVersion(component, config)
  if (!version) {
    throw new Error(
      `[supatype] versions.${component} is not pinned in supatype.config.ts (omit versions to use latest)`,
    )
  }
  return version
}

// ---------------------------------------------------------------------------
// Latest version resolution from CDN
// ---------------------------------------------------------------------------

/**
 * Fetch the latest available version for a component.
 * Each component directory on the CDN exposes `latest.json` → `{"version":"x.y.z"}`.
 */
export async function fetchLatestVersion(component: Component): Promise<string> {
  const url = `${CDN_BASE}/${component}/latest.json`
  const resp = await withRetry(() => cdnGet(url))
  if (!resp.ok) {
    throw new Error(`Failed to fetch latest version for ${component} from ${url}: HTTP ${resp.status}. Try again in a moment.`)
  }
  const latest = parseLatestJson(resp, `latest.json for ${component}`)
  // A product version no longer says which PostgreSQL the archive was built for.
  if (component === "postgres") {
    setPostgresMajor(latest.pgMajor)
    latestNamesPostgresMajor = latest.namesMajor
  }
  return latest.version
}

interface LatestJson {
  version: string
  pgMajor: string
  /** Whether the file stated `pg_major`, as a product release does and an older one does not. */
  namesMajor: boolean
}

function parseLatestJson(resp: { text(): string }, what: string): LatestJson {
  const data: unknown = JSON.parse(resp.text())
  const object = isJsonObject(data) ? data : undefined
  const version = object?.["version"]
  if (typeof version !== "string" || version.trim() === "") {
    throw new Error(`Invalid ${what}: missing "version" field`)
  }
  return {
    version: version.trim(),
    pgMajor: object === undefined ? DEFAULT_POSTGRES_MAJOR : pgMajorFromLatestJson(object),
    namesMajor: object !== undefined && normalisePostgresMajor(object["pg_major"]) !== undefined,
  }
}

/** The version a CDN `latest.json` (`{"version":"x.y.z"}`) names, or a throw naming the file. */
export async function readLatestVersion(resp: { text(): string }, what: string): Promise<string> {
  return parseLatestJson(resp, what).version
}

/** Fetch the latest version for all components concurrently. Missing CDN entries are omitted. */
export async function fetchAllLatestVersions(): Promise<Partial<Record<Component, string>>> {
  const results = await Promise.all(
    BINARY_COMPONENTS.map(async (c) => {
      try {
        return [c, await fetchLatestVersion(c)] as const
      } catch {
        return [c, undefined] as const
      }
    }),
  )
  const out: Partial<Record<Component, string>> = {}
  for (const [c, v] of results) {
    if (v) out[c] = v
  }
  return out
}

// ---------------------------------------------------------------------------
// Download all components (used by postinstall + supatype update)
// ---------------------------------------------------------------------------

/**
 * Download all component binaries for the current platform.
 * Skips components that are already cached.
 * Fails gracefully when graceful=true (suitable for postinstall).
 */
/**
 * Verify cached binaries for the current platform (used by integration CI).
 * Only checks components present in `versions`; unpublished CDN components
 * (no latest.json yet) are skipped with a log so CI can land before first release.
 * Throws if a pinned component is missing from cache or fails format checks.
 */
export function verifyCachedBinaries(versions: Partial<ComponentVersions> | undefined): void {
  if (!versions) {
    throw new Error("[supatype] verifyCachedBinaries requires pinned versions")
  }
  const platform = currentPlatform()
  for (const component of BINARY_COMPONENTS) {
    const version = versions[component]
    if (typeof version !== "string" || version.trim() === "") {
      console.log(
        `[supatype] skipping verify for ${component} (no version, CDN latest.json not published yet)`,
      )
      continue
    }
    const destPath = join(cachePath(component, version), binaryName(component, version, platform))
    if (!cachedArtifactLooksValid(component, destPath)) {
      throw new Error(
        `[supatype] Cached ${component} v${version} is missing or invalid at ${destPath}. ` +
          "Run: supatype update (or delete ~/.supatype/cache and retry).",
      )
    }
  }
}

export async function downloadAll(
  versions: Partial<ComponentVersions> | undefined,
  graceful = false,
): Promise<void> {
  const platform = currentPlatform()
  const components: Component[] = [...BINARY_COMPONENTS]
  const latest = await fetchAllLatestVersions()

  for (const component of components) {
    const version = versions?.[component] ?? defaultComponentVersion(component) ?? latest[component]
    if (!version || version === VERSION_PIN_LOCAL) continue
    try {
      await download(component, version, platform)
    } catch (err) {
      const msg = `[supatype] Failed to download ${component}: ${errorMessage(err)}`
      if (graceful) {
        console.error(msg)
      } else {
        throw new Error(msg)
      }
    }
  }
}

#!/usr/bin/env node
/**
 * What a release run still has to publish, so a rerun finishes a version instead of rebuilding it.
 *
 * release.yml asks once, right after `prepare`, and gates every publish job on the answer.
 *
 * latestFlags is the one rule for whether a version may take a moving name (cli/, realtime/ and
 * storage/latest.json, Docker `latest` and `X.Y`, npm's `latest`, Homebrew, the GitHub release), so
 * rerunning an old tag cannot move any of them back. Each writer asks it when it writes, not once
 * per run: "Re-run failed jobs" reuses earlier job outputs, and a newer release may have come since.
 *
 * A lookup that fails throws. Only a clear "not found" reads as not published.
 *
 * Usage:
 *   node scripts/release-state.mjs plan <version>             every flag, as key=value lines
 *   node scripts/release-state.mjs latest <version>           move_latest=true|false
 *   node scripts/release-state.mjs npm-tag <version>          the dist-tag to publish under
 *   node scripts/release-state.mjs docker <image> <version>   state= and retag= for one image
 *   node scripts/release-state.mjs latest-json <component> <version>
 *   node scripts/release-state.mjs download <component> <version> <dir>
 */
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { CDN, publishedPackages, REGISTRY } from "./check-cli-release.mjs"

const ROOT = join(fileURLToPath(import.meta.url), "..", "..")
const TIMEOUT_MS = 30_000
const ATTEMPTS = 3
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/
const MANIFEST_TYPES = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ")

const CDN_COMPONENTS = ["cli", "realtime", "storage"]

/** Every image release.yml pushes, by the name of its output. */
export const IMAGES = {
  docker_storage: "supatype/storage",
  docker_realtime: "supatype/realtime",
  docker_functions_worker: "supatype/functions-worker",
  docker_studio: "supatype/studio",
  docker_control_plane: "supatype/control-plane",
  docker_schema_compile: "ghcr.io/supatype/schema-compile",
  docker_site_build: "ghcr.io/supatype/site-build",
}

function parseVersion(text) {
  const match = SEMVER.exec(text)
  if (match === null) return undefined
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4]?.split(".") ?? [] }
}

/** One prerelease identifier against another, as semver orders them. */
function compareIdentifiers(a, b) {
  const [aNumber, bNumber] = [/^\d+$/.test(a), /^\d+$/.test(b)]
  if (aNumber && bNumber) return Number(a) - Number(b)
  if (aNumber !== bNumber) return aNumber ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}

function compareParsed(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a.core[i] !== b.core[i]) return a.core[i] - b.core[i]
  }
  if (a.pre.length === 0 || b.pre.length === 0) return b.pre.length - a.pre.length
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i += 1) {
    const diff = compareIdentifiers(a.pre[i], b.pre[i])
    if (diff !== 0) return diff
  }
  return a.pre.length - b.pre.length
}

/**
 * Which moving names `version` may take, given the repository's tags.
 *
 * `latest`: the newest stable release. `minor`: the newest stable patch of its X.Y line.
 * `dockerLatest`: `latest`, or the newest prerelease while no stable tag exists at all.
 */
export function latestFlags(version, tags) {
  const own = parseVersion(version)
  if (own === undefined) throw new Error(`not a version: '${version}'`)
  const released = tags.map((tag) => parseVersion(tag.replace(/^v/, ""))).filter((v) => v !== undefined)
  const stable = released.filter((v) => v.pre.length === 0)
  const isNewest = (among) => among.every((other) => compareParsed(own, other) >= 0)
  const isStable = own.pre.length === 0
  const latest = isStable && isNewest(stable)
  const line = stable.filter((v) => v.core[0] === own.core[0] && v.core[1] === own.core[1])
  return {
    latest,
    minor: isStable && isNewest(line),
    dockerLatest: latest || (!isStable && stable.length === 0 && isNewest(released)),
  }
}

/**
 * Whether an answer says "there is no such file". The CDN's bucket does not allow listing, so a
 * missing file is a 403 with S3's AccessDenied document, not a 404. Any other 403 (a firewall, a
 * refused token) is not an answer.
 */
async function isAbsent(response) {
  if (response.status === 404) return true
  return response.status === 403 && (await response.text()).includes("<Code>AccessDenied</Code>")
}

/** The npm dist-tag: a prerelease keeps its channel, and only the newest stable takes `latest`. */
export function npmTag(version, tags) {
  if (version.includes("-")) return ["alpha", "beta"].find((channel) => version.includes(channel)) ?? "next"
  return latestFlags(version, tags).latest ? "latest" : "backport"
}

/** A request answered "here it is" or "no such thing". Anything else is retried, then thrown. */
export async function ask(fetcher, url, init = {}, delayMs = 2_000) {
  let failure = ""
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
      if (response.ok || (await isAbsent(response))) return response
      failure = `HTTP ${response.status}`
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err)
    }
    if (attempt < ATTEMPTS) await new Promise((done) => setTimeout(done, delayMs * attempt))
  }
  throw new Error(`cannot tell whether ${url} is published: ${failure}`)
}

/** The CDN's answer past any cached one, so an early 404 is never stored under the real URL. */
const fresh = (path) => `${CDN}${path}?release-check=${Date.now()}`

/** The `<hash>  <name>` lines of a checksums.sha256. */
const manifestEntries = (manifest) =>
  manifest.split("\n").filter((line) => line.trim() !== "").map((line) => {
    const [hash, name = ""] = line.trim().split(/\s+/)
    return { hash, name: name.replace(/^\*/, "") }
  })

/** Whether the manifest, its signature and every file it names are all served. */
async function cdnComplete(component, version, fetcher) {
  const prefix = `/${component}/v${version}`
  const manifest = await ask(fetcher, fresh(`${prefix}/checksums.sha256`))
  if (!manifest.ok) return false
  const names = manifestEntries(await manifest.text()).map((entry) => entry.name)
  if (names.length === 0) return false
  for (const name of ["checksums.sha256.minisig", ...names]) {
    // One byte, not HEAD: a missing file is told apart from a refusal by the body of the answer.
    const file = await ask(fetcher, fresh(`${prefix}/${name}`), { headers: { range: "bytes=0-0" } })
    if (!file.ok) return false
    await file.body?.cancel()
  }
  return true
}

/** `publish` (build and upload), `point` (only latest.json is behind) or `done`. */
export async function cdnState(component, version, moveLatest, fetcher) {
  if (!(await cdnComplete(component, version, fetcher))) return "publish"
  if (!moveLatest) return "done"
  const pointer = await ask(fetcher, fresh(`/${component}/latest.json`))
  if (!pointer.ok) return "point"
  return (await pointer.json()).version === version ? "done" : "point"
}

/** `publish` while any package is missing; the publish step skips the ones already out. */
export async function npmState(names, version, fetcher) {
  for (const name of names) {
    const response = await ask(fetcher, `${REGISTRY}/@supatype%2f${name}/${version}`)
    if (!response.ok) return "publish"
  }
  return "done"
}

/** Where an image lives, and the credentials its token endpoint takes when the run has them. */
function registryOf(image, env) {
  const basic = (user, secret) => (user && secret ? `Basic ${Buffer.from(`${user}:${secret}`).toString("base64")}` : undefined)
  if (image.startsWith("ghcr.io/")) {
    const repo = image.slice("ghcr.io/".length)
    return {
      repo,
      token: `https://ghcr.io/token?service=ghcr.io&scope=repository:${repo}:pull`,
      api: "https://ghcr.io/v2",
      basic: basic("token", env.GHCR_TOKEN),
    }
  }
  return {
    repo: image,
    token: `https://auth.docker.io/token?service=registry.docker.io&scope=repository:${image}:pull`,
    api: "https://registry-1.docker.io/v2",
    basic: basic(env.DOCKERHUB_USERNAME, env.DOCKERHUB_TOKEN),
  }
}

/** A lookup of an image's tags: the digest a tag names, or undefined when there is no such tag. */
export async function tagReader(image, fetcher, env) {
  const registry = registryOf(image, env)
  const auth = registry.basic === undefined ? {} : { headers: { authorization: registry.basic } }
  const granted = await ask(fetcher, registry.token, auth)
  if (!granted.ok) throw new Error(`no registry token for ${image}: HTTP ${granted.status}`)
  const { token } = await granted.json()
  const headers = { authorization: `Bearer ${token}`, accept: MANIFEST_TYPES }
  return async (tag) => {
    const response = await ask(fetcher, `${registry.api}/${registry.repo}/manifests/${tag}`, { method: "HEAD", headers })
    if (!response.ok) return undefined
    const digest = response.headers.get("docker-content-digest")
    if (digest === null) throw new Error(`${image}:${tag} answered without a digest`)
    return digest
  }
}

/**
 * `build` when the version tag is missing: push it, then point every tag in `retag` at it. An
 * existing tag is kept: `retag` names the moving tags that should point at it and do not, and
 * `done` means there is nothing left.
 */
export async function imageState(version, flags, digestOf) {
  const [major, minor] = version.split(".")
  const moving = [...(flags.minor ? [`${major}.${minor}`] : []), ...(flags.dockerLatest ? ["latest"] : [])]
  const digest = await digestOf(version)
  if (digest === undefined) return { state: "build", retag: moving }
  const retag = []
  for (const tag of moving) {
    if ((await digestOf(tag)) !== digest) retag.push(tag)
  }
  return { state: retag.length === 0 ? "done" : "retag", retag }
}

/** Every output of release.yml's `published` job. */
export async function releasePlan({ version, tags, packages, fetcher, env }) {
  const flags = latestFlags(version, tags)
  const components = CDN_COMPONENTS.map(async (name) => [name, await cdnState(name, version, flags.latest, fetcher)])
  const npm = npmState(packages, version, fetcher).then((state) => ["npm", state])
  const images = Object.entries(IMAGES).map(async ([output, image]) => {
    const { state } = await imageState(version, flags, await tagReader(image, fetcher, env))
    return [output, state]
  })
  return { move_latest: flags.latest, ...Object.fromEntries(await Promise.all([...components, npm, ...images])) }
}

export function latestJson(component, version, date) {
  const checksums = component === "cli" ? {} : { checksums_url: `${CDN}/${component}/v${version}/checksums.sha256` }
  return `${JSON.stringify({ version, date, ...checksums })}\n`
}

async function fetchFile(url, fetcher) {
  const response = await ask(fetcher, url)
  if (!response.ok) throw new Error(`${url} is not on the CDN`)
  return Buffer.from(await response.arrayBuffer())
}

/** A published release's files, as the CDN serves them, each checked against its manifest. */
export async function download(component, version, dir, fetcher) {
  const base = `${CDN}/${component}/v${version}`
  mkdirSync(dir, { recursive: true })
  const manifest = await fetchFile(`${base}/checksums.sha256`, fetcher)
  writeFileSync(join(dir, "checksums.sha256"), manifest)
  writeFileSync(join(dir, "checksums.sha256.minisig"), await fetchFile(`${base}/checksums.sha256.minisig`, fetcher))
  for (const { hash, name: file } of manifestEntries(manifest.toString("utf8"))) {
    if (!/^[A-Za-z0-9._-]+$/.test(file)) throw new Error(`refusing the file name '${file}'`)
    const body = await fetchFile(`${base}/${file}`, fetcher)
    if (createHash("sha256").update(body).digest("hex") !== hash) throw new Error(`${file} does not match checksums.sha256`)
    writeFileSync(join(dir, file), body)
  }
}

/** The repository's v* tags, asked of origin so a shallow checkout answers in full. */
function originTags() {
  const listing = execFileSync("git", ["ls-remote", "--tags", "--refs", "origin", "v*"], { cwd: ROOT, encoding: "utf8" })
  return listing.split("\n").map((line) => line.split("refs/tags/")[1]).filter(Boolean)
}

const print = (values) => {
  for (const [key, value] of Object.entries(values)) console.log(`${key}=${value}`)
}

async function planCommand(version) {
  const workflow = readFileSync(join(ROOT, ".github", "workflows", "release.yml"), "utf8")
  const packages = publishedPackages(workflow)
  if (packages.length === 0) throw new Error("release.yml lists no npm packages")
  print(await releasePlan({ version, tags: originTags(), packages, fetcher: fetch, env: process.env }))
}

async function dockerCommand(image, version) {
  const flags = latestFlags(version, originTags())
  const { state, retag } = await imageState(version, flags, await tagReader(image, fetch, process.env))
  print({ state, retag: retag.join(" ") })
}

const COMMANDS = {
  plan: planCommand,
  latest: (version) => print({ move_latest: latestFlags(version, originTags()).latest }),
  "npm-tag": (version) => console.log(npmTag(version, originTags())),
  docker: dockerCommand,
  "latest-json": (component, version) => process.stdout.write(latestJson(component, version, new Date().toISOString().slice(0, 10))),
  download: (component, version, dir) => download(component, version, dir, fetch),
}

async function main([command, ...args]) {
  const run = COMMANDS[command]
  if (run === undefined || args.length === 0) throw new Error(`usage: release-state.mjs <${Object.keys(COMMANDS).join("|")}> ...`)
  await run(...args)
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    await main(process.argv.slice(2))
  } catch (err) {
    console.error(`release-state: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}

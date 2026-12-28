#!/usr/bin/env node
/**
 * Write the signed-release manifests for one realtime version.
 *
 * Usage: node packages/realtime/scripts/release-manifest.mjs <binaries-dir> <version>
 *
 * Writes `<binaries-dir>/checksums.sha256` in sha256sum's format (`<hex>  <name>`), covering every
 * platform binary the CLI downloads. latest.json is written later, by scripts/cdn-release.sh, and
 * only for the newest stable release. The CLI refuses a component whose release has no minisign-signed checksums
 * manifest, and published paths are immutable, so a version that goes out without one can never be
 * fixed, only superseded. Refusing here, before anything is uploaded, is the only place it can be.
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

/** The CLI's binaryName("realtime", ...) for each platform it supports, and nothing else. */
const RELEASE_BINARIES = [
  "supatype-realtime-darwin-amd64",
  "supatype-realtime-darwin-arm64",
  "supatype-realtime-linux-amd64",
  "supatype-realtime-linux-arm64",
  "supatype-realtime-windows-amd64.exe",
]

const SEMVER = /^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex")
}

function checksumsManifest(dir) {
  const missing = RELEASE_BINARIES.filter((name) => !existsSync(join(dir, name)))
  if (missing.length > 0) {
    throw new Error(`refusing to write checksums: missing ${missing.join(", ")} in ${dir}`)
  }
  return RELEASE_BINARIES.map((name) => `${sha256(join(dir, name))}  ${name}\n`).join("")
}

function main(argv) {
  const [dir, version] = argv
  if (dir === undefined || version === undefined) {
    throw new Error("usage: release-manifest.mjs <binaries-dir> <version>")
  }
  if (!SEMVER.test(version)) throw new Error(`refusing to publish version '${version}': not a semantic version`)
  writeFileSync(join(dir, "checksums.sha256"), checksumsManifest(dir))
  process.stdout.write(readFileSync(join(dir, "checksums.sha256"), "utf8"))
}

try {
  main(process.argv.slice(2))
} catch (err) {
  console.error(`release-manifest: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}

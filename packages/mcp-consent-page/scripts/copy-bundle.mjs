// Copy the built consent page into a directory the auth server embeds:
//
//   pnpm --filter @supatype/mcp-consent-page bundle <target dir>
//
// The target is `internal/auth/oauthserver/consentui/` in the server repository. The page and its
// hashed assets are replaced; anything else already there (its README) is left alone.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const DIST = resolve(dirname(fileURLToPath(import.meta.url)), "..", "dist")

/** Replace the page and its assets in `target` with the build in `dist`. */
export function copyBundle(target, dist = DIST) {
  if (!existsSync(join(dist, "index.html"))) {
    throw new Error(`No build in ${dist}. Run "pnpm --filter @supatype/mcp-consent-page build" first.`)
  }
  mkdirSync(target, { recursive: true })
  rmSync(join(target, "index.html"), { force: true })
  rmSync(join(target, "assets"), { recursive: true, force: true })
  for (const name of readdirSync(dist)) {
    cpSync(join(dist, name), join(target, name), { recursive: statSync(join(dist, name)).isDirectory() })
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2]
  if (target === undefined || target === "") {
    console.error("Usage: copy-bundle <target dir>")
    process.exit(2)
  }
  copyBundle(resolve(target))
  console.log(`Copied the consent page bundle to ${resolve(target)}`)
}

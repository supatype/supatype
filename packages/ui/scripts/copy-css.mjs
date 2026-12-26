// Copies the rich text editor's stylesheet into dist/ so the "./styles.css" export resolves.
//
// The editor and its stylesheet moved to @supatype/editor. This package's styles.css was only ever
// the editor's rules, so it is now a copy of that package's built stylesheet, kept for apps that
// import "@supatype/ui/styles.css".
import { copyFileSync, mkdirSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const from = fileURLToPath(import.meta.resolve("@supatype/editor/styles.css"))
const to = join(pkgDir, "dist", "styles.css")

mkdirSync(dirname(to), { recursive: true })
copyFileSync(from, to)

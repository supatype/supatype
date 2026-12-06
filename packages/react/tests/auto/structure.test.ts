import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

/** What the inputs and tables may import: nothing from the Studio app or a router, and `@supatype/ui` only through the one file that names the parts. */

const ROOT = fileURLToPath(new URL("../../src/auto", import.meta.url))

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourcesUnder(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })
}

/** Every module specifier a file imports, exports from, or loads with `import()`. */
function specifiersOf(path: string): string[] {
  const text = readFileSync(path, "utf8")
  return Array.from(text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g), (m) => m[1] ?? "")
}

const FILES = sourcesUnder(ROOT)

describe("the inputs' imports", () => {
  it("finds the sources it scans", () => {
    expect(FILES.length).toBeGreaterThan(40)
  })

  it("name nothing from Studio and no router", () => {
    const offenders = FILES.flatMap((file) =>
      specifiersOf(file)
        .filter((s) => /studio|react-router|@tanstack\/(react-)?router|next\/(navigation|router|link)|wouter/.test(s))
        .map((s) => `${relative(ROOT, file)} imports ${s}`),
    )
    expect(offenders).toEqual([])
  })

  it("reach no file outside the react package's own source", () => {
    const offenders = FILES.flatMap((file) =>
      specifiersOf(file)
        .filter((s) => s.startsWith(".") && !join(file, "..", s).startsWith(join(ROOT, "..")))
        .map((s) => `${relative(ROOT, file)} imports ${s}`),
    )
    expect(offenders).toEqual([])
  })

  it("take every part from @supatype/ui through parts.tsx only", () => {
    const users = FILES.filter((file) => specifiersOf(file).some((s) => s === "@supatype/ui" || s.startsWith("@supatype/ui/")))
    expect(users.map((f) => relative(ROOT, f).replaceAll("\\", "/")).sort()).toEqual(["parts.tsx"])
  })

  it("use no colour token: every colour comes from a part", () => {
    const withoutComments = (file: string): string => readFileSync(file, "utf8").replace(/\/\/.*$/gm, "")
    const offenders = FILES.filter((file) => /\btk\b/.test(withoutComments(file))).map((f) => relative(ROOT, f).replaceAll("\\", "/"))
    expect(offenders).toEqual([])
  })

  it("add no listeners to the document of their own: dismissing a panel is the Popover part's job", () => {
    const offenders = FILES.filter((file) => /document.addEventListener/.test(readFileSync(file, "utf8"))).map((f) => relative(ROOT, f).replaceAll("\\", "/"))
    expect(offenders).toEqual([])
  })

  it("say why something was refused through one error message, so every refusal reads and is announced alike", () => {
    const offenders = FILES.filter((file) => /role="alert"/.test(readFileSync(file, "utf8")))
    expect(offenders.map((f) => relative(ROOT, f).replaceAll("\\", "/"))).toEqual(["field-error.tsx"])
  })
})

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

  it("write Yes and No from one place, so a cell, a preview and a filter say the same words", () => {
    const offenders = FILES.filter((file) => /"Yes"/.test(readFileSync(file, "utf8"))).map((f) => relative(ROOT, f).replaceAll("\\", "/"))
    expect(offenders).toEqual(["lib/yes-no.ts"])
  })

  it("cut long text with one helper, so every cut ends in the same ellipsis", () => {
    const cuts = /\.slice\([^)]*\)[^`\n]*\}…|\.slice\([^)]*\)[^\n]*\+ "…"/
    const offenders = FILES.filter((file) => cuts.test(readFileSync(file, "utf8"))).map((f) => relative(ROOT, f).replaceAll("\\", "/"))
    // relation-data cuts an id to its first characters, which is a different thing from cutting text to a length.
    expect(offenders).toEqual(["lib/relation-data.ts", "lib/truncate.ts"])
  })

  it("say why something was refused through one error message, so every refusal reads and is announced alike", () => {
    const offenders = FILES.filter((file) => /role="alert"/.test(readFileSync(file, "utf8")))
    expect(offenders.map((f) => relative(ROOT, f).replaceAll("\\", "/"))).toEqual(["field-error.tsx"])
  })
})

describe("the shared readers", () => {
  it("are not written again here: the duration, point and object checks are the record checks' own", () => {
    const own = /function\s+(isJsonObject|parseDuration|formatDuration|durationMsOf|geoPointOf|decodeEwkbPoint|formatGeoPoint|checkLatLng|toEwkt)\b/
    const offenders = FILES.filter((file) => own.test(readFileSync(file, "utf8"))).map((f) => relative(ROOT, f).replaceAll("\\", "/"))
    expect(offenders).toEqual([])
  })
})

describe("the record form's imports and elements", () => {
  const FORM = FILES.filter((file) => relative(ROOT, file).replaceAll("\\", "/").startsWith("form/"))

  it("finds the form's sources", () => {
    expect(FORM.length).toBeGreaterThan(8)
  })

  it("draw no native element but the form: everything else comes from the parts", () => {
    const withoutComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")
    const tags = new Set(
      FORM.filter((file) => file.endsWith(".tsx")).flatMap((file) =>
        Array.from(withoutComments(readFileSync(file, "utf8")).matchAll(/(?<![\w$])<([a-z][a-zA-Z0-9]*)[\s>/]/g), (m) => m[1] ?? ""),
      ),
    )
    expect([...tags]).toEqual(["form"])
  })
})

import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

/**
 * The auto parts are plain React over the client: they may not reach into Studio, and they may not
 * import a router, because an app's own router is not theirs to choose.
 */

const AUTO = join(fileURLToPath(new URL("../../src/auto", import.meta.url)))

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(ts|tsx)$/.test(name) ? [path] : []
  })
}

/** Every module specifier a file imports or re-exports from, or loads with `import()`. */
function specifiers(source: string): string[] {
  const found = source.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)
  return Array.from(found, (m) => m[1] ?? "")
}

const ROUTERS = /^(react-router(-dom)?|@tanstack\/(react-)?router|next\/(navigation|router|link)|wouter|@remix-run\/.*|@reach\/router)$/

describe("what packages/react/src/auto imports", () => {
  const files = sources(AUTO)

  it("finds the files it is checking", () => {
    expect(files.length).toBeGreaterThan(10)
  })

  it("never names Studio", () => {
    const offenders = files.filter((f) => specifiers(readFileSync(f, "utf8")).some((s) => /studio/i.test(s)))
    expect(offenders).toEqual([])
  })

  it("never names a router", () => {
    const offenders = files.filter((f) => specifiers(readFileSync(f, "utf8")).some((s) => ROUTERS.test(s)))
    expect(offenders).toEqual([])
  })

  it("is not fooled by how an import is written", () => {
    const text = `import x from "react-router-dom"\nexport { y } from '../../../studio/src/a.js'\nconst z = await import("wouter")`
    expect(specifiers(text)).toEqual(["react-router-dom", "../../../studio/src/a.js", "wouter"])
  })
})

// Compiles single utility classes with Tailwind v3 and with Tailwind v4 (the two fixture
// dependencies), and returns what each class declares. Used to compare the colours @supatype/ui's
// classes resolve to, and to check that a token variable reaches them.
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import postcss from "postcss"

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(resolve(here, "package.json"))

/** Every custom property declared on :root or :host in `root`, in order (v4's theme variables). */
function themeVariables(root) {
  const vars = {}
  root.walkRules((rule) => {
    if (!/(^|,)\s*(:root|:host)\b/.test(rule.selector)) return
    rule.walkDecls(/^--/, (decl) => { vars[decl.prop] = decl.value })
  })
  return vars
}

/** The declarations of the utility rules in `root`, in source order, nested ones included. */
function utilityDeclarations(root) {
  const decls = []
  root.walkRules((rule) => {
    if (/(^|,)\s*(:root|:host)\b/.test(rule.selector) || !rule.selector.includes(".")) return
    rule.walkDecls((decl) => { decls.push({ prop: decl.prop, value: decl.value }) })
  })
  return decls
}

/** @returns {Promise<(cls: string) => Promise<{decls: {prop: string, value: string}[], theme: Record<string, string>}>>} */
export async function createV3() {
  const tailwind = require("tailwind-v3")
  return async (cls) => {
    const config = { content: [{ raw: cls, extension: "html" }], darkMode: "class", corePlugins: { preflight: false } }
    const out = await postcss([tailwind(config)]).process("@tailwind utilities;", { from: undefined })
    const root = postcss.parse(out.css)
    return { decls: utilityDeclarations(root), theme: themeVariables(root) }
  }
}

/** @returns {Promise<(cls: string) => Promise<{decls: {prop: string, value: string}[], theme: Record<string, string>}>>} */
export async function createV4() {
  const { compile } = await import("@tailwindcss/node")
  const css = '@import "tailwindcss"; @custom-variant dark (&:where(.dark, .dark *));'
  return async (cls) => {
    // A fresh compile per class: a compiler keeps every candidate it has built, so reusing one
    // would put earlier classes in later results.
    const compiler = await compile(css, { base: here, onDependency() {} })
    const root = postcss.parse(compiler.build([cls]))
    return { decls: utilityDeclarations(root), theme: themeVariables(root) }
  }
}

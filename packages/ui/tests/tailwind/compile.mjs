// Compiles utility classes with Tailwind v3 and with Tailwind v4 (devDependencies of this package,
// not dependencies), one build per version for a whole set of classes, and returns what each class
// declares. Used to check the colours @supatype/ui's classes resolve to, and that a token variable
// reaches them.
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import postcss from "postcss"

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(resolve(here, "../../package.json"))
const ROOT = /(^|,)\s*(:root|:host)\b/

/** Every custom property declared on :root or :host in `root`, in order (v4's theme variables). */
function themeVariables(root) {
  const vars = {}
  root.walkRules((rule) => {
    if (!ROOT.test(rule.selector)) return
    rule.walkDecls(/^--/, (decl) => { vars[decl.prop] = decl.value })
  })
  return vars
}

/** The class a selector starts with, unescaped: `.dark\:hover\:bg-x:hover` is `dark:hover:bg-x`. */
export function leadingClass(selector) {
  if (selector[0] !== ".") return undefined
  let name = ""
  for (let i = 1; i < selector.length; i++) {
    const char = selector[i]
    if (char === "\\") {
      const hex = selector.slice(i + 1).match(/^[0-9a-fA-F]{1,6}\s?/)
      name += hex ? String.fromCodePoint(parseInt(hex[0], 16)) : selector[i + 1]
      i += hex ? hex[0].length : 1
    } else if (/[\s:,>+~.[(]/.test(char)) break
    else name += char
  }
  return name
}

/** `Map<class, { decls, theme }>` for the classes the compiled `css` has a rule for. */
function declarationsByClass(css, classes) {
  const root = postcss.parse(css)
  const theme = themeVariables(root)
  const found = new Map(classes.map((cls) => [cls, { decls: [], theme }]))
  root.walkRules((rule) => {
    const entry = found.get(leadingClass(rule.selector) ?? "")
    if (entry === undefined || ROOT.test(rule.selector)) return
    rule.walkDecls((decl) => { entry.decls.push({ prop: decl.prop, value: decl.value }) })
  })
  return found
}

/** Compiles `classes` with Tailwind v3. */
async function compileV3(classes) {
  const config = { content: [{ raw: classes.join(" "), extension: "html" }], darkMode: "class", corePlugins: { preflight: false } }
  const out = await postcss([require("tailwind-v3")(config)]).process("@tailwind utilities;", { from: undefined })
  return declarationsByClass(out.css, classes)
}

/** Compiles `classes` with Tailwind v4, with `dark:` following a `.dark` class as the README says. */
async function compileV4(classes) {
  const { compile } = await import("@tailwindcss/node")
  const css = '@import "tailwindcss"; @custom-variant dark (&:where(.dark, .dark *));'
  const compiler = await compile(css, { base: here, onDependency() {} })
  return declarationsByClass(compiler.build(classes), classes)
}

const COMPILERS = { v3: compileV3, v4: compileV4 }

/** `Map<class, { decls, theme }>` for `classes` under Tailwind `version` ("v3" or "v4"). */
export function compileClasses(version, classes) {
  return COMPILERS[version]([...new Set(classes)])
}

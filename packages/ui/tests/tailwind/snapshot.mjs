// Turns the fixture page into "what colour does each element have, in each state, in light and in
// dark": the thing that must not change when a class is renamed to read a token instead.
import { rawColours, resolveColours } from "./resolve.mjs"
import { renderedClassLists } from "./cases.mjs"

/** Splits `hover:dark:bg-[color:var(--a)]` on the colons outside brackets: variants, then the utility. */
export function splitVariants(cls) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < cls.length; i++) {
    if (cls[i] === "[") depth += 1
    if (cls[i] === "]") depth -= 1
    if (cls[i] === ":" && depth === 0) { parts.push(cls.slice(start, i)); start = i + 1 }
  }
  return { variants: parts, utility: cls.slice(start) }
}

/**
 * `{ "<state>|<property>": { light, dark } }` for one element's classes. `vars` are the variables an
 * app set: `light` on :root, `dark` under .dark (which applies on top of :root in dark mode).
 */
function elementColours(classes, compiled, vars) {
  const light = {}
  const dark = {}
  const darkVars = { ...vars.light, ...vars.dark }
  const fallback = {}
  for (const cls of classes) {
    const { variants } = splitVariants(cls)
    const isDark = variants.includes("dark")
    const state = variants.filter((v) => v !== "dark").sort().join(":")
    const own = resolveColours(compiled.get(cls), isDark ? darkVars : vars.light)
    const inDark = isDark ? own : resolveColours(compiled.get(cls), darkVars)
    for (const [prop, colour] of Object.entries(own)) (isDark ? dark : light)[`${state}|${prop}`] = colour
    if (!isDark) for (const [prop, colour] of Object.entries(inDark)) fallback[`${state}|${prop}`] = colour
  }
  const keys = [...new Set([...Object.keys(light), ...Object.keys(dark)])].sort()
  return Object.fromEntries(keys.map((k) => [k, { light: light[k] ?? null, dark: dark[k] ?? fallback[k] ?? null }]))
}

/** Compiles every distinct class on the fixture page with `compileClass`. */
export async function compileAll(compileClass, lists = renderedClassLists()) {
  const compiled = new Map()
  for (const cls of new Set(lists.flatMap((c) => c.elements.flat()))) compiled.set(cls, await compileClass(cls))
  return compiled
}

/** The colour snapshot of the fixture page under one Tailwind version. */
export function snapshot(compiled, vars = { light: {}, dark: {} }, lists = renderedClassLists()) {
  return Object.fromEntries(lists.map(({ name, elements }) => [name, elements.map((cls) => elementColours(cls, compiled, vars))]))
}

/** The raw resolved text behind a snapshot entry, for reporting a difference. */
export function rawOf(compiled, cls, vars = {}) {
  return rawColours(compiled.get(cls), vars)
}

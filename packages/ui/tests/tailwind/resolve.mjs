// Resolves the colour declarations of a compiled class to a comparable colour: var() with its
// fallback, color-mix() against transparent, and the colour spaces Tailwind v3 and v4 write.
import { converter, parse } from "culori"

const toRgb = converter("rgb")
const COLOUR_PROPS = new Set(["background-color", "color", "border-color", "outline-color", "accent-color", "--tw-ring-color"])

/** Index of the `)` closing the `(` at `open`. */
function closeOf(text, open) {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth += 1
    if (text[i] === ")" && --depth === 0) return i
  }
  throw new Error("unbalanced parentheses in " + text)
}

/** Splits `text` on commas outside parentheses. */
function splitTop(text) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth += 1
    if (text[i] === ")") depth -= 1
    if (text[i] === "," && depth === 0) { parts.push(text.slice(start, i)); start = i + 1 }
  }
  parts.push(text.slice(start))
  return parts
}

/** `value` with every var(--name, fallback) replaced by the variable's value, or its fallback. */
export function substitute(value, vars) {
  let at = value.indexOf("var(")
  while (at !== -1) {
    const end = closeOf(value, at + 3)
    const [name, ...rest] = splitTop(value.slice(at + 4, end))
    const known = vars[name.trim()]
    const replacement = known ?? (rest.length > 0 ? rest.join(",").trim() : "")
    value = value.slice(0, at) + replacement + value.slice(end + 1)
    at = value.indexOf("var(")
  }
  return value
}

/** A colour string as [r, g, b, alpha] rounded for comparison, or the text itself when unparsable. */
function normalise(text) {
  const mix = text.match(/^color-mix\(in \w+,\s*(.+?)\s+(\d+(?:\.\d+)?)%\s*,\s*transparent\s*\)$/)
  const colour = parse(mix ? mix[1] : text)
  if (colour === undefined) return text
  const rgb = toRgb(colour)
  const alpha = (rgb.alpha ?? 1) * (mix ? Number(mix[2]) / 100 : 1)
  const round = (n) => Math.round(Math.min(1, Math.max(0, n)) * 255)
  return [round(rgb.r), round(rgb.g), round(rgb.b), Math.round(alpha * 1000) / 1000].join(",")
}

/**
 * The colours a compiled class sets, as `{ property: "r,g,b,a" }`. `vars` are the variables in
 * effect (an app's overrides and the theme's); the class's own custom properties apply too.
 */
export function resolveColours({ decls, theme }, vars = {}) {
  const own = {}
  for (const { prop, value } of decls) if (prop.startsWith("--")) own[prop] = value
  const scope = { ...theme, ...own, ...vars }
  const colours = {}
  for (const { prop, value } of decls) {
    if (COLOUR_PROPS.has(prop)) colours[prop] = normalise(substitute(value, scope).trim())
  }
  return colours
}

/** The raw text of each colour declaration, with variables substituted, for reporting. */
export function rawColours({ decls, theme }, vars = {}) {
  const own = {}
  for (const { prop, value } of decls) if (prop.startsWith("--")) own[prop] = value
  const scope = { ...theme, ...own, ...vars }
  const raw = {}
  for (const { prop, value } of decls) if (COLOUR_PROPS.has(prop)) raw[prop] = substitute(value, scope).trim()
  return raw
}

// What colour a token class must resolve to: the colour its token's default (in the spec) has under
// the Tailwind version being compiled, found by compiling the plain palette class of the same name.
import { referenceClass } from "./shared.mjs"
import { resolveColours } from "./resolve.mjs"
import { splitVariants } from "./snapshot.mjs"

const TOKEN_UTILITY = /^(?:bg|text|border|ring|outline|accent)-\[color:(.+)\]$/

/** `{ name, dark, tint }` for a class that draws a token's colour, or undefined for any other class. */
export function tokenOf(cls) {
  const { variants, utility } = splitVariants(cls)
  const value = utility.match(TOKEN_UTILITY)?.[1]
  const name = value?.match(/var\(--st-([a-z-]+),/)?.[1]
  if (value === undefined || name === undefined) return undefined
  const tint = value.startsWith("color-mix") ? Number(value.match(/_(\d+)%,transparent\)$/)?.[1]) : undefined
  return { name, dark: variants.includes("dark"), tint }
}

/** The one colour `compiled`'s class `cls` sets, as "r,g,b,a". */
export function colourOf(compiled, cls) {
  const colours = Object.values(resolveColours(compiled.get(cls)))
  if (colours.length !== 1) throw new Error(`${cls} sets ${colours.length} colours`)
  return colours[0]
}

/** `colour` ("r,g,b,a") with its alpha scaled by `percent`/100. */
export function tinted(colour, percent) {
  const parts = colour.split(",")
  parts[3] = String(Math.round(Number(parts[3]) * percent * 10) / 1000)
  return parts.join(",")
}

/** The colour token class `cls` must have: its default's reference class, tinted when `cls` is a tint. */
export function expectedColour(compiled, { dark, tint }, pair) {
  const colour = colourOf(compiled, referenceClass(dark ? pair.dark : pair.light))
  return tint === undefined ? colour : tinted(colour, tint)
}

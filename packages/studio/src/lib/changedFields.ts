import { isJsonObject } from "./json.js"

/** Structural equality for the values a record holds: scalars, arrays and plain objects. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]))
  }
  if (!isJsonObject(a) || !isJsonObject(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && sameValue(a[k], b[k]))
}

/**
 * The entries of `next` that differ from `base`, so a save sends what the person changed.
 *
 * Strict on purpose: a number against its string, or one date format against another, counts as a
 * change. Sending a value that did not move costs nothing, while treating a real edit as unchanged
 * would drop it. A missing key and null are the same: nothing.
 */
export function changedFields(base: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(next)) {
    const before = key in base ? base[key] : null
    if (!sameValue(before, value ?? null)) out[key] = value
  }
  return out
}

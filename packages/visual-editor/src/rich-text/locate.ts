import type { BlockPath } from "@supatype/client/bindings"
import { ATTR, BLOCK_SELECTOR, blockLocation } from "../markers.js"

/** Where a marked field lives: the model field, the block holding it, and its name inside that block. */
export interface FieldLocation {
  field: string
  path?: BlockPath
  sub?: string
}

/**
 * The location of the field a mount element marks. Stands in for `fieldLocation` of field-location.ts,
 * which the page text work adds: the integrator swaps this call for that one.
 */
export function locateMount(element: Element): FieldLocation | null {
  const name = element.getAttribute(ATTR.field)
  if (name === null || name === "") return null
  const block = element.closest(BLOCK_SELECTOR)
  if (block === null) return { field: name }
  const where = blockLocation(block)
  return where === null ? null : { field: where.field, path: where.path, sub: name }
}

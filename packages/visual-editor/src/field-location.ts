import type { BlockPath } from "@supatype/client/bindings"
import { ATTR, blockAt, blockLocation } from "./markers.js"

/**
 * Where a marked element's value lives: the model field, and for an element inside a block, the
 * block's path and the element's own name within the block (`sub`).
 */
export interface FieldLocation {
  field: string
  path?: BlockPath
  sub?: string
}

/** The location of the value `element` shows, or null when it is not marked or its block's markers do not add up. */
export function fieldLocation(element: Element): FieldLocation | null {
  const name = element.getAttribute(ATTR.field)
  if (name === null || name === "") return null
  const block = blockAt(element.parentElement)
  if (block === null) return { field: name }
  const where = blockLocation(block)
  return where === null ? null : { field: where.field, path: where.path, sub: name }
}

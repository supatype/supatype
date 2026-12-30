import { isNodeStep, type BlockPath } from "@supatype/client/bindings"
import { ATTR, blockAt, blockLocation } from "./markers.js"
import { isObject } from "./objects.js"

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
  // An element that is itself a record is not part of a block around it.
  const block = element.hasAttribute(ATTR.model) ? null : blockAt(element.parentElement)
  if (block === null) return { field: name }
  const where = blockLocation(block)
  return where === null ? null : { field: where.field, path: where.path, sub: name }
}

/** The block a path step names inside `container`, or undefined. A node step never names one here. */
function stepInto(container: unknown, step: BlockPath[number]): unknown {
  if (isNodeStep(step) || !Array.isArray(container)) return undefined
  return container[step.index]
}

/** The fields of the block `path` names, walking each step's list in the block that holds it. A block is stored as `{ type, data }`. */
function fieldsAt(data: Record<string, unknown>, path: BlockPath): Record<string, unknown> | null {
  let fields = data
  for (const step of path) {
    const block = stepInto(fields[step.field], step)
    if (!isObject(block) || !isObject(block["data"])) return null
    fields = block["data"]
  }
  return fields
}

/** The stored value at `loc`, before any language is picked. */
export function storedAt(data: Record<string, unknown>, loc: FieldLocation): unknown {
  if (loc.path === undefined) return data[loc.field]
  if (loc.sub === undefined) return undefined
  return fieldsAt(data, loc.path)?.[loc.sub]
}

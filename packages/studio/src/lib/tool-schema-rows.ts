import type { ToolInputSchema, ToolProperty } from "@supatype/shared/mcp-app-tools"

/** One line of a tool's schema table: a property by its path, its type, whether it is required, and what it says. */
export interface SchemaRow {
  path: string
  type: string
  required: boolean
  description: string
}

/** How deep a schema is unfolded; a row's own fields sit three levels in (`records[].field`). */
const MAX_DEPTH = 3

function typeOf(property: ToolProperty): string {
  const base = Array.isArray(property.type) ? property.type.join(" or ") : (property.type ?? "any")
  return property.enum === undefined ? base : `${base}: ${property.enum.map((value) => value ?? "null").join(", ")}`
}

function bounds(property: ToolProperty): string {
  const parts = [
    property.minimum !== undefined ? `min ${property.minimum}` : "",
    property.maximum !== undefined ? `max ${property.maximum}` : "",
  ].filter((part) => part !== "")
  return parts.join(", ")
}

function describe(property: ToolProperty): string {
  return [property.description ?? "", bounds(property)].filter((part) => part !== "").join(" ")
}

/** The properties of an object or of an array's items, with the path each hangs under. */
function childrenOf(property: ToolProperty, path: string): Array<[string, ToolProperty, string[]]> {
  if (property.properties !== undefined) return Object.entries(property.properties).map(([name, child]) => [`${path}.${name}`, child, property.required ?? []])
  if (property.items?.properties !== undefined) {
    const items = property.items
    return Object.entries(items.properties ?? {}).map(([name, child]) => [`${path}[].${name}`, child, items.required ?? []])
  }
  return []
}

function rowsOf(entries: Array<[string, ToolProperty, boolean]>, depth: number): SchemaRow[] {
  return entries.flatMap(([path, property, required]) => {
    const row: SchemaRow = { path, type: typeOf(property), required, description: describe(property) }
    if (depth >= MAX_DEPTH) return [row]
    const nested = childrenOf(property, path).map(([childPath, child, parents]): [string, ToolProperty, boolean] => [childPath, child, parents.includes(childPath.split(/[.[\]]+/).pop() ?? "")])
    return [row, ...rowsOf(nested, depth + 1)]
  })
}

/** Every property of a schema, nested ones under their parent, in the order the schema states them. */
export function schemaRows(schema: ToolInputSchema): SchemaRow[] {
  const required = schema.required ?? []
  return rowsOf(Object.entries(schema.properties).map(([name, property]): [string, ToolProperty, boolean] => [name, property, required.includes(name)]), 1)
}

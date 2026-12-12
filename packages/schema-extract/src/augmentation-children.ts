import type { ManifestChild } from "@supatype/shared"
import { astModels } from "./ast-read.js"
import { quoteKey, resolveTableName } from "./augmentation-generator.js"
import { childEntries } from "./mcp-app-manifest.js"

/** One relation as `SupatypeChildren` types it: the child's table and kind, what may be done, and the link the route fills. */
function relationLine(child: ManifestChild): string {
  const ops = child.ops.map((op) => JSON.stringify(op)).join(" | ")
  const omit = child.foreign_key.length === 0 ? "never" : child.foreign_key.map((column) => JSON.stringify(column)).join(" | ")
  const kind = child.kind ?? "hasMany"
  return `        ${quoteKey(child.field)}: { table: ${JSON.stringify(child.table)}; kind: ${JSON.stringify(kind)}; ops: ${ops}; omit: ${omit} }`
}

/**
 * The `SupatypeChildren` interface body, one entry per model that declares `children`, keyed by its
 * table and then by relation. `supatype.nested(table)` types each child row from it: the child's own
 * insert or update row without the link column back to the parent, which the route fills.
 *
 * Empty when no model declares children, so a project that uses none generates what it did before.
 */
export function childrenLines(ast: unknown): string[] {
  const models = astModels(ast)
  const entries = models.flatMap((model) => {
    const children = childEntries(models, model, "public")
    if (children.length === 0) return []
    return [`      ${quoteKey(resolveTableName(model))}: {`, ...children.map(relationLine), "      }"]
  })
  return entries.length === 0 ? [] : ["  interface SupatypeChildren {", ...entries, "  }"]
}

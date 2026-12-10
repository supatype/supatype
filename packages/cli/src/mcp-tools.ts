/**
 * The one check on a custom app MCP tool that needs the project's config: its function exists.
 * Everything else about a tool (the checks on a declaration, the manifest entry it becomes) is read
 * from the schema alone by @supatype/schema-extract, and is re-exported here.
 */
import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { mcpToolsOf } from "@supatype/schema-extract/mcp-tools"
import { functionsPathCandidatesFromProject, type SupatypeProjectConfig } from "./project-config.js"

export * from "@supatype/schema-extract/mcp-tools"

/** True when `<functions dir>/<fn>/index.ts` exists in any candidate functions directory. */
function functionExists(fn: string, config: SupatypeProjectConfig, cwd: string): boolean {
  return functionsPathCandidatesFromProject(config, cwd).some((dir) => existsSync(resolve(dir, fn, "index.ts")))
}

/** Refuse a function tool whose directory has no `index.ts`. Needs the project's config, so it runs after extraction. */
export function assertMcpToolFunctions(ast: unknown, config: SupatypeProjectConfig, cwd: string): void {
  for (const tool of mcpToolsOf(ast)) {
    if (tool.backing.kind === "function" && !functionExists(tool.backing.function, config, cwd)) {
      throw new Error(`McpTool "${tool.name}": no functions/${tool.backing.function}/index.ts`)
    }
  }
}

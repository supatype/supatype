/**
 * Whether a project declares any `Topic<>`, which decides if PostgREST exposes the `topics` schema:
 * the generated `topics.publish`, `claim`, `read`, `commit` and `release` functions are reached at
 * `/rpc/*` with `Content-Profile: topics`, and a schema PostgREST does not serve answers `PGRST106`.
 */
import { existsSync } from "node:fs"
import { loadSchemaAst } from "./config.js"
import { schemaPathFromProject, type SupatypeProjectConfig } from "./project-config.js"

/**
 * Whether the schema on disk declares a topic. A schema that fails to load reads as "no topics",
 * which is the narrower answer: deciding the exposed-schema list is the wrong moment to report a
 * syntax error, and `push` and `dev` do it properly moments later with the file and line.
 */
export function projectHasTopics(cwd: string, config: SupatypeProjectConfig): boolean {
  try {
    const schemaPath = schemaPathFromProject(config, cwd)
    if (!existsSync(schemaPath)) return false
    return (loadSchemaAst(schemaPath, cwd).topics?.length ?? 0) > 0
  } catch {
    return false
  }
}

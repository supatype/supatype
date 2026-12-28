/**
 * Whether a project declares any `Topic<>` or `Queue<>`, which decides if PostgREST exposes the
 * `topics` and `queues` schemas: their generated functions are reached at `/rpc/*` with
 * `Content-Profile: topics` or `queues`, and a schema PostgREST does not serve answers `PGRST106`.
 */
import { existsSync } from "node:fs"
import { loadSchemaAst } from "./config.js"
import { schemaPathFromProject, type SupatypeProjectConfig } from "./project-config.js"

export interface ProjectMessaging {
  topics: boolean
  queues: boolean
}

const NEITHER: ProjectMessaging = { topics: false, queues: false }

/**
 * What the schema on disk declares. A schema that fails to load reads as "neither", which is the
 * narrower answer: deciding the exposed-schema list is the wrong moment to report a syntax error,
 * and `push` and `dev` do it properly moments later with the file and line.
 */
export function projectMessaging(cwd: string, config: SupatypeProjectConfig): ProjectMessaging {
  try {
    const schemaPath = schemaPathFromProject(config, cwd)
    if (!existsSync(schemaPath)) return NEITHER
    const ast = loadSchemaAst(schemaPath, cwd)
    return { topics: (ast.topics?.length ?? 0) > 0, queues: (ast.queues?.length ?? 0) > 0 }
  } catch {
    return NEITHER
  }
}

/** Whether the schema declares a topic, which is what opens the Kafka port: a queue does not. */
export function projectHasTopics(cwd: string, config: SupatypeProjectConfig): boolean {
  return projectMessaging(cwd, config).topics
}

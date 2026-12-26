/**
 * What `supatype.config.ts` adds to the schema for versioned models: the publishing settings, and the
 * realtime mode. Which models keep drafts is read from the AST alone, by the package that extracts it
 * (@supatype/schema-extract), and is re-exported here for the callers that ask the project.
 */
import { existsSync } from "node:fs"
import { loadSchemaAst } from "./config.js"
import type { SupatypeProjectConfig } from "./project-config.js"
import type { ExtractedSchemaAstV2 } from "@supatype/schema-extract/schema-ast-v2"
import { schemaHasVersionedModels } from "@supatype/schema-extract/model-versioning"
import { draftVisibilityRoles, previewLimits, schemaPathFromProject } from "./project-config.js"
import { studioSettings } from "./studio-admin-roles.js"

export {
  DEFAULT_VERSIONS_KEPT,
  keepsDrafts,
  modelsWithVersionsAndFieldRules,
  resolveVersionsOptions,
  schemaHasVersionedModels,
  versionedModels,
  type VersionedModel,
  type VersionsOptions,
} from "@supatype/schema-extract/model-versioning"

/**
 * Whether this project on disk has any versioned model.
 *
 * A schema that fails to load reads as "no versioned models", the narrower answer: deciding the
 * exposed-schema list is the wrong moment to report a syntax error, and `push` and `dev` do it
 * properly moments later with the file and line. Narrower rather than wider on purpose, since the
 * failure mode of guessing wrong here is exposing a schema of drafts.
 */
export function projectHasVersionedModels(cwd: string, config: SupatypeProjectConfig): boolean {
  try {
    const schemaPath = schemaPathFromProject(config, cwd)
    if (!existsSync(schemaPath)) return false
    return schemaHasVersionedModels(loadSchemaAst(schemaPath, cwd))
  } catch {
    return false
  }
}

/**
 * The AST with every project setting the engine reads attached: publishing when anything is
 * versioned, realtime when the config states it, and the Studio settings (`withStudioSettings`).
 *
 * The engine compiles draft visibility into the generated policies, and it **refuses** a push whose
 * schema has versioned models and carries no settings rather than applying a default. That refusal
 * is the reason this is safe to add at a handful of call sites instead of somewhere unmissable: a
 * path that forgets fails loudly at push time, naming what is missing, rather than quietly
 * narrowing or widening who can read unpublished content.
 *
 * Returns the AST untouched for a project with no versioned model, so nothing else grows a key it
 * has no use for.
 */
export function withPublishing(
  ast: ExtractedSchemaAstV2,
  config: SupatypeProjectConfig,
): ExtractedSchemaAstV2 {
  return withStudioSettings(withRealtime(withDraftSettings(ast, config), config), config)
}

/**
 * The AST with the project's Studio settings under `studio`. The API server serves Studio the admin
 * config a push stored, so a setting that reached only the file the CLI writes never reached
 * Studio. The engine adds these to the copy it stores, and an older engine ignores the key.
 */
export function withStudioSettings(ast: ExtractedSchemaAstV2, config: SupatypeProjectConfig): ExtractedSchemaAstV2 {
  return { ...ast, studio: studioSettings(config) }
}

/**
 * The AST with `realtime.channels` from the config, when the config states it. Left off otherwise:
 * the engine reads a missing mode as `open`, which is also what a project that never set it had.
 * Rides on every path that sends a schema because `withPublishing` calls it.
 */
export function withRealtime(ast: ExtractedSchemaAstV2, config: SupatypeProjectConfig): ExtractedSchemaAstV2 {
  const channels = config.realtime?.channels
  return channels === undefined ? ast : { ...ast, realtime: { channels } }
}

function withDraftSettings(ast: ExtractedSchemaAstV2, config: SupatypeProjectConfig): ExtractedSchemaAstV2 {
  if (!schemaHasVersionedModels(ast)) return ast

  const limits = previewLimits(config)
  return {
    ...ast,
    publishing: {
      draftVisibility: draftVisibilityRoles(config),
      previewDefaultTtl: limits.defaultTtl,
      previewMaxRecordTtl: limits.maxRecordTtl,
      previewMaxProjectTtl: limits.maxProjectTtl,
      previewAllowProjectScope: limits.allowProjectScope,
    },
  }
}

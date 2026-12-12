import { AST_VERSION, type ExtractedSchemaAstV2 } from "@supatype/schema-extract/schema-ast-v2"

/** A schema AST with no models, as the loader returns for an empty schema. */
export function emptyAst(): ExtractedSchemaAstV2 {
  return { astVersion: AST_VERSION, models: [] }
}

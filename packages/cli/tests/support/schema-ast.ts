import { AST_VERSION, type ExtractedSchemaAstV2 } from "../../src/schema-ast-v2.js"

/** A schema AST with no models, as the loader returns for an empty schema. */
export function emptyAst(): ExtractedSchemaAstV2 {
  return { astVersion: AST_VERSION, models: [] }
}

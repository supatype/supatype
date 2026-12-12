/**
 * @supatype/schema-extract: reads a Supatype schema from TypeScript types. The CLI and Supatype Cloud
 * both import it, so a plan made in Cloud is the plan the CLI would have made.
 *
 * Most callers import a module directly (`@supatype/schema-extract/manifest-maps`); this is the short list.
 */
export { extractSchemaAstFromTypes, extractSchemaAstFromSources, loadSourceFilesFrom } from "./type-extractor.js"
export { hookDeployPieces, hookDeployMaps, declaredHandlerNames } from "./manifest-maps.js"
export { parseRenameJournal, withRenameJournal } from "./rename-journal.js"
export { compileSchema } from "./compile.js"
export type {
  CompileOutcome,
  CompileRequest,
  Diagnostic,
  HookDeployShape,
  SentFile,
} from "./compile-request.js"

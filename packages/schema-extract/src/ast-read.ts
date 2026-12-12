/**
 * Reading a schema AST that arrives untyped. The readers live in `@supatype/shared` so Supatype Cloud
 * reads a stored AST by the same rules; they are re-exported here for the extractor and the CLI.
 */
export { astModels, isNonEmptyObject, objectAt, primaryKeyColumn, primaryKeyColumns } from "@supatype/shared"

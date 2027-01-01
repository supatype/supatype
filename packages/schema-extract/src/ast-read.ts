/**
 * Reading a schema AST that arrives untyped. The readers live in `@supatype/shared` so Supatype Cloud
 * reads a stored AST by the same rules; they are re-exported here for the extractor and the CLI.
 */
import { isJsonObject, isString } from "@supatype/shared"
import type { FeaturePackageAst } from "./schema-ast-v2.js"

export { astModels, isNonEmptyObject, objectAt, primaryKeyColumn, primaryKeyColumns } from "@supatype/shared"

/** The feature packages a compiled schema uses. */
export function featurePackagesOf(ast: unknown): FeaturePackageAst[] {
  const listed = isJsonObject(ast) ? ast["featurePackages"] : undefined
  return Array.isArray(listed) ? listed.filter(isFeaturePackageAst) : []
}

function isFeaturePackageAst(value: unknown): value is FeaturePackageAst {
  return isJsonObject(value) && isString(value["name"]) && isString(value["version"])
}

/**
 * The three maps a push sends for generic integrations (`integrations`, `sources`, `erasure`), built
 * and checked in one place so the preflight, the hooks deploy and the local manifest cannot disagree.
 *
 * `integrations` is compiled from the project's `integrations/` folder. `sources` and `erasure` are read
 * from the schema. Then every source is checked against the definitions and the schema; a failure
 * names the model and what to change, and a warning is for the person pushing.
 */
import { manifestMaps } from "@supatype/schema-extract/manifest-maps"
import type { ErasureMap, IntegrationMap, SourceMap } from "@supatype/types"
import type { SupatypeProjectConfig } from "../project-config.js"
import { assertSourcesValid, SourceCheckError } from "./check.js"
import { compileIntegrations, IntegrationCompileError } from "./compile.js"
import { integrationSecretNames, nativeIntegrationEnv, unsetSecretWarnings } from "./secret-env.js"
import { IntegrationLoadError, loadIntegrations, type DefinitionImporter, type IntegrationsPathConfig } from "./load.js"

/**
 * The project config, read for the folder its definitions live in. `SupatypeProjectConfig` does not
 * name the `integrations: { path }` key yet, so the two are joined here rather than a weak type being
 * handed a config it shares no property with.
 */
export type ProjectWithIntegrations = SupatypeProjectConfig & IntegrationsPathConfig

export interface IntegrationDeployMaps {
  integrations: IntegrationMap
  sources: SourceMap
  erasure: ErasureMap
  /** Reported, never fatal. */
  warnings: string[]
}

/**
 * The project's compiled definitions alone, for the local manifest. A definition that cannot be read
 * or compiled is said once and leaves the manifest's `integrations` as it was, rather than stopping the
 * write of everything else; the push preflight is what refuses it.
 */
export function compiledIntegrationsOrWarn(cwd: string, config: ProjectWithIntegrations, warn: (message: string) => void): IntegrationMap | undefined {
  try {
    return compileIntegrations(loadIntegrations(cwd, config))
  } catch (err) {
    const lines = integrationProblemLines(err)
    if (lines === undefined) throw err
    warn(`the project's integrations could not be read: ${lines.join("; ")}`)
    return undefined
  }
}

/**
 * Every `env("NAME")` the project's definitions name, for the compose file and native dev to pass on
 * to the server. A definition that cannot be read is said once and contributes none.
 */
export function projectIntegrationSecretNames(cwd: string, config: ProjectWithIntegrations, warn: (message: string) => void): string[] {
  const compiled = compiledIntegrationsOrWarn(cwd, config, warn)
  return compiled === undefined ? [] : integrationSecretNames(compiled)
}

/**
 * What native dev gives the server for the integration secrets: `SUPATYPE_INTEGRATION_<NAME>` for each
 * name `environment` has a value for, with a warning for each name it lacks.
 */
export function nativeIntegrationServerEnv(
  cwd: string,
  config: ProjectWithIntegrations,
  environment: Readonly<Record<string, string | undefined>>,
  warn: (message: string) => void,
): Record<string, string> {
  const integrations = compiledIntegrationsOrWarn(cwd, config, warn) ?? {}
  for (const warning of unsetSecretWarnings(integrations, environment)) warn(warning)
  return nativeIntegrationEnv(integrationSecretNames(integrations), environment)
}

/**
 * Load and compile the project's definitions, read the schema's sources and erasure columns, and check
 * them against each other. Throws {@link IntegrationLoadError}, {@link IntegrationCompileError} or
 * {@link SourceCheckError}; a project with no `integrations/` folder and no source returns empty maps.
 */
export function buildIntegrationMaps(
  cwd: string,
  config: ProjectWithIntegrations,
  ast: unknown,
  importer?: DefinitionImporter,
): IntegrationDeployMaps {
  const integrations = compileIntegrations(loadIntegrations(cwd, config, importer))
  const { sources = {}, erasure = {} } = manifestMaps(ast, config)
  const warnings = assertSourcesValid(sources, integrations, ast)
  return { integrations, sources, erasure, warnings }
}

/** The lines a failed {@link buildIntegrationMaps} says, or undefined for an error that is not one of its own. */
export function integrationProblemLines(err: unknown): string[] | undefined {
  if (err instanceof SourceCheckError) return err.problems
  if (err instanceof IntegrationLoadError || err instanceof IntegrationCompileError) return [err.message]
  return undefined
}

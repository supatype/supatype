/**
 * The maps a push sends for generic integrations (`integrations`, `sources`, `erasure`), built and
 * checked in one place so the preflight, the hooks deploy and the local manifest cannot disagree.
 *
 * `integrations` is compiled from the project's `integrations/` folder. `sources` and `erasure` are read
 * from the schema. Then every source is checked against the definitions and the schema; a failure
 * names the model and what to change, and a warning is for the person pushing.
 */
import { manifestMaps } from "@supatype/schema-extract/manifest-maps"
import type { ManifestMaps } from "@supatype/shared"
import type { IntegrationMap } from "@supatype/types"
import type { SupatypeProjectConfig } from "../project-config.js"
import { assertSourcesValid, SourceCheckError } from "./check.js"
import { siteRebuildSecretNames } from "../site-rebuild-config.js"
import { compileIntegrations, IntegrationCompileError } from "./compile.js"
import { integrationSecretNames, nativeIntegrationEnv, unsetSecretWarnings, type SecretEnvironment } from "./secret-env.js"
import { IntegrationLoadError, loadIntegrations, type DefinitionImporter } from "./load.js"

/** Every manifest map for a schema, with the project's compiled definitions among them. */
export type ProjectMaps = ManifestMaps & { integrations: IntegrationMap }

export interface IntegrationDeployMaps {
  /** Built once per push, by the preflight, and carried to every later step. */
  maps: ProjectMaps
  /** Reported, never fatal. */
  warnings: string[]
}

/**
 * The project's compiled definitions alone, for the local manifest. A definition that cannot be read
 * or compiled is said once and leaves the manifest's `integrations` as it was, rather than stopping the
 * write of everything else; the push preflight is what refuses it.
 */
export function compiledIntegrationsOrWarn(cwd: string, config: SupatypeProjectConfig, warn: (message: string) => void): IntegrationMap | undefined {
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
export function projectIntegrationSecretNames(cwd: string, config: SupatypeProjectConfig, warn: (message: string) => void): string[] {
  const compiled = compiledIntegrationsOrWarn(cwd, config, warn)
  // The site rebuild target's secret rides the same road: the server reads it as SUPATYPE_INTEGRATION_<NAME>.
  return [...new Set([...(compiled === undefined ? [] : integrationSecretNames(compiled)), ...siteRebuildSecretNames(config)])].sort()
}

/**
 * What native dev gives the server for the integration secrets: `SUPATYPE_INTEGRATION_<NAME>` for each
 * name `environment` has a value for, with a warning for each name it lacks.
 */
export function nativeIntegrationServerEnv(
  cwd: string,
  config: SupatypeProjectConfig,
  environment: SecretEnvironment,
  warn: (message: string) => void,
): Record<string, string> {
  const integrations = compiledIntegrationsOrWarn(cwd, config, warn) ?? {}
  for (const warning of unsetSecretWarnings(integrations, environment)) warn(warning)
  const targetNames = siteRebuildSecretNames(config)
  for (const name of targetNames.filter((item) => environment[item] === undefined || environment[item] === "")) {
    warn(`${name} is not set; the site rebuild target will not be reached`)
  }
  return nativeIntegrationEnv([...new Set([...integrationSecretNames(integrations), ...targetNames])].sort(), environment)
}

/**
 * Load and compile the project's definitions, read the schema's maps, and check the sources against
 * the definitions. Throws {@link IntegrationLoadError}, {@link IntegrationCompileError} or
 * {@link SourceCheckError}; a project with no `integrations/` folder and no source returns empty maps.
 */
export function buildIntegrationMaps(
  cwd: string,
  config: SupatypeProjectConfig,
  ast: unknown,
  importer?: DefinitionImporter,
): IntegrationDeployMaps {
  const integrations = compileIntegrations(loadIntegrations(cwd, config, importer))
  const maps = { ...manifestMaps(ast, config, integrations), integrations }
  const warnings = assertSourcesValid(maps.sources, integrations, ast)
  return { maps, warnings }
}

/** The lines a failed {@link buildIntegrationMaps} says, or undefined for an error that is not one of its own. */
export function integrationProblemLines(err: unknown): string[] | undefined {
  if (err instanceof SourceCheckError) return err.problems
  if (err instanceof IntegrationLoadError || err instanceof IntegrationCompileError) return [err.message]
  return undefined
}

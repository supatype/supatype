/**
 * The maps a push sends for generic integrations (`integrations`, `sources`, `erasure`), built and
 * checked in one place so the preflight, the hooks deploy and the local manifest cannot disagree.
 *
 * `integrations` is compiled from the project's `integrations/` folder. `sources` and `erasure` are read
 * from the schema. Then every source is checked against the definitions and the schema; a failure
 * names the model and what to change, and a warning is for the person pushing.
 */
import { existsSync } from "node:fs"
import { manifestMaps } from "@supatype/schema-extract/manifest-maps"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"
import { webhookSecretNames } from "@supatype/schema-extract/model-webhooks"
import { emailSecretNames } from "@supatype/schema-extract/model-emails"
import type { EmailMap, ManifestMaps, WebhookMap } from "@supatype/shared"
import type { IntegrationMap } from "@supatype/types"
import { schemaPathFromProject, type SupatypeProjectConfig } from "../project-config.js"
import { assertSourcesValid, SourceCheckError } from "./check.js"
import { siteRebuildSecretNames } from "../site-rebuild-config.js"
import { compileIntegrations, IntegrationCompileError } from "./compile.js"
import { integrationSecretNames, nativeIntegrationEnv, unsetSecretWarnings, warnUnsetSchemaSecrets, type SchemaSecretNames, type SecretEnvironment } from "./secret-env.js"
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
  const schema = schemaSecretNames(cwd, config, warn)
  // The site rebuild target, schema webhooks and email recipients ride the same road: the server reads each name as
  // SUPATYPE_INTEGRATION_<NAME>.
  return [
    ...new Set([
      ...(compiled === undefined ? [] : integrationSecretNames(compiled)),
      ...siteRebuildSecretNames(config),
      ...schema.webhooks,
      ...schema.emails,
    ]),
  ].sort()
}

/** Every webhook URL or signing secret variable a schema names, each once, sorted. */
export function webhookSecretNamesFromMaps(webhooks: WebhookMap | undefined): string[] {
  const names = new Set<string>()
  for (const entries of Object.values(webhooks ?? {})) {
    for (const entry of Object.values(entries)) {
      if (typeof entry.url !== "string") names.add(entry.url.env)
      names.add(entry.secret.env)
    }
  }
  return [...names].sort()
}

/** Every recipient variable the declared emails name, each once, sorted. */
export function emailSecretNamesFromMaps(emails: EmailMap | undefined): string[] {
  const names = new Set<string>()
  for (const entries of Object.values(emails ?? {})) {
    for (const entry of Object.values(entries)) {
      if ("env" in entry.to) names.add(entry.to.env)
    }
  }
  return [...names].sort()
}

const NO_SCHEMA_NAMES: SchemaSecretNames = { webhooks: [], emails: [] }

/** Read the schema's variable names for compose and native dev; a schema error leaves them out. */
export function schemaSecretNames(cwd: string, config: SupatypeProjectConfig, warn: (message: string) => void): SchemaSecretNames {
  const schemaPath = schemaPathFromProject(config, cwd)
  if (!existsSync(schemaPath)) return NO_SCHEMA_NAMES
  try {
    const ast = extractSchemaAstFromTypes(schemaPath, cwd)
    return ast === null ? NO_SCHEMA_NAMES : { webhooks: webhookSecretNames(ast), emails: emailSecretNames(ast) }
  } catch {
    warn("the project's webhook and email variables could not be read from the schema")
    return NO_SCHEMA_NAMES
  }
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
  const schema = schemaSecretNames(cwd, config, warn)
  warnUnsetSchemaSecrets(schema, (name) => environment[name] !== undefined && environment[name] !== "", warn)
  return nativeIntegrationEnv(
    [...new Set([...integrationSecretNames(integrations), ...targetNames, ...schema.webhooks, ...schema.emails])].sort(),
    environment,
  )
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

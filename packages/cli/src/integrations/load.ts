/**
 * Finds a project's integration definitions and reads them, the way hooks are found: one directory
 * per definition under `integrations/`, an `index.ts` inside it, `_`-prefixed and dot directories
 * ignored. Each is run through `importModuleAsJson`, so a definition is read by the same interpreter
 * as `supatype.config.ts` and `env("NAME")` arrives as the `env(NAME)` string it evaluates to.
 */
import { existsSync, readdirSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type { IntegrationDefinition } from "@supatype/types"
import { readEnvFile } from "../env-file.js"
import type { SupatypeProjectConfig } from "../project-config.js"
import { importModuleAsJson, type RunResult } from "../tsx-runner.js"

export const DEFAULT_INTEGRATIONS_DIR = "integrations"
const ENTRY_FILE = "index.ts"

/** The part of the project config this reads: `integrations: { path }` overrides the folder. */
export type IntegrationsPathConfig = Pick<SupatypeProjectConfig, "integrations">

/** A definition that cannot be read: it failed to evaluate, is not an object, or is named wrongly. */
export class IntegrationLoadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "IntegrationLoadError"
  }
}

/**
 * Runs one entry file with `env` as its environment and returns what it printed. Replaceable, so the
 * rules can be tested without a subprocess.
 */
export type DefinitionImporter = (entryFile: string, cwd: string, env: NodeJS.ProcessEnv) => RunResult

const importWithTsx: DefinitionImporter = (entryFile, cwd, env) =>
  importModuleAsJson(pathToFileURL(entryFile).href, { cwd, env })

/** The folder the definitions live in, `./integrations` unless the config says otherwise. */
export function integrationsDir(cwd: string, config: IntegrationsPathConfig = {}): string {
  return resolve(cwd, config.integrations?.path ?? DEFAULT_INTEGRATIONS_DIR)
}

/** The definition folders under `dir` that hold an `index.ts`, by name, `_` and dot directories left out. */
export function listIntegrationFolders(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((entry) => !entry.startsWith("_") && !entry.startsWith("."))
    .filter((entry) => statSync(join(dir, entry)).isDirectory() && existsSync(join(dir, entry, ENTRY_FILE)))
    .sort()
}

function isDefinition(value: unknown): value is IntegrationDefinition {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "name" in value
}

function parseDefinition(folder: string, printed: string): IntegrationDefinition {
  let value: unknown
  try {
    value = JSON.parse(printed)
  } catch {
    throw new IntegrationLoadError(`integrations/${folder}/index.ts did not export a definition (default export must be defineIntegration({ ... }))`)
  }
  if (!isDefinition(value)) {
    throw new IntegrationLoadError(`integrations/${folder}/index.ts must export default defineIntegration({ name: "${folder}", ... })`)
  }
  if (value.name !== folder) {
    throw new IntegrationLoadError(`integrations/${folder}/index.ts: name is ${JSON.stringify(value.name)} but the folder is "${folder}"; they must match`)
  }
  return value
}

function loadOne(dir: string, folder: string, run: (entryFile: string) => RunResult): IntegrationDefinition {
  const result = run(join(dir, folder, ENTRY_FILE))
  if (result.exitCode !== 0) {
    throw new IntegrationLoadError(`integrations/${folder}/index.ts failed to load:\n${(result.stderr || result.stdout).trim()}`)
  }
  return parseDefinition(folder, result.stdout)
}

/**
 * Every definition in the project, by folder name. A definition that fails to load stops the push
 * naming its folder; a project with no `integrations/` folder has none.
 */
export function loadIntegrations(
  cwd: string,
  config: IntegrationsPathConfig = {},
  importer: DefinitionImporter = importWithTsx,
): IntegrationDefinition[] {
  const dir = integrationsDir(cwd, config)
  const folders = listIntegrationFolders(dir)
  if (folders.length === 0) return []
  // The environment every definition runs with: `.env` under the shell's variables, read once.
  const env = { ...readEnvFile(cwd), ...process.env }
  return folders.map((folder) => loadOne(dir, folder, (entryFile) => importer(entryFile, cwd, env)))
}

/**
 * The build manifest Cloud mounts beside the source archive. Every field is untrusted input: a
 * requested value is checked here, before anything is extracted, installed or built.
 */
import { isArrayOf, isBoolean, isJsonObject, isOneOf, isRecordOf, isShape, isString, optional } from "@supatype/shared"

export const BUILD_PACKAGE_MANAGERS = ["pnpm", "npm", "yarn", "bun"] as const
export type BuildPackageManager = (typeof BUILD_PACKAGE_MANAGERS)[number]

export interface BuildSettings {
  framework?: string
  packageManager?: BuildPackageManager
  buildCommand?: string
  outputDirectory?: string
  directory?: string
  spa?: boolean
}

export interface BuildManifest {
  build: BuildSettings
  apiUrl?: string
  anonKey?: string
  publicEnv: Record<string, string>
  secrets: string[]
  sourceParts?: number
  uploadUrl?: string
  /** `locked`: install the lockfile exactly, with no package's scripts. Absent: install as usual. */
  install?: "locked"
}

const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,63}$/
const SERVICE_ROLE = /SERVICE_ROLE/

const isBuildShape = isShape({
  framework: optional(isString),
  packageManager: optional(isOneOf(BUILD_PACKAGE_MANAGERS)),
  buildCommand: optional(isString),
  outputDirectory: optional(isString),
  directory: optional(isString),
  spa: optional(isBoolean),
})

/** True for a name that would hand the build a Supatype service role key. */
export function isServiceRoleName(name: string): boolean {
  return SERVICE_ROLE.test(name.toUpperCase())
}

/** Why `name` is not a build secret, or undefined when it is one. The answer never includes a value. */
export function secretNameProblem(name: string): string | undefined {
  if (isServiceRoleName(name)) return `${name} names a service role key, which a build never receives`
  if (name.toUpperCase().startsWith("SUPATYPE_")) return `${name} starts with SUPATYPE_, which is reserved for platform values`
  if (!SECRET_NAME.test(name)) return `${name} is not a valid build secret name`
  return undefined
}

function nonEmptyString(value: unknown, path: string): string {
  if (!isString(value) || value.trim() === "") throw new Error(`${path} must be a non-empty string`)
  return value
}

function optionalText(raw: Record<string, unknown>, key: string, path: string): string | undefined {
  const value = raw[key]
  return value === undefined ? undefined : nonEmptyString(value, `${path}.${key}`)
}

function parseBuild(raw: unknown): BuildSettings {
  if (raw === undefined) return {}
  if (!isJsonObject(raw) || !isBuildShape(raw)) throw new Error("build must be an object with known field types")
  const framework = optionalText(raw, "framework", "build")
  const buildCommand = optionalText(raw, "buildCommand", "build")
  const outputDirectory = optionalText(raw, "outputDirectory", "build")
  const directory = optionalText(raw, "directory", "build")
  return {
    ...(framework !== undefined && { framework }),
    ...(raw.packageManager !== undefined && { packageManager: raw.packageManager }),
    ...(buildCommand !== undefined && { buildCommand }),
    ...(outputDirectory !== undefined && { outputDirectory }),
    ...(directory !== undefined && { directory }),
    ...(raw.spa !== undefined && { spa: raw.spa }),
  }
}

function parsePublicEnv(raw: unknown): Record<string, string> {
  if (raw === undefined) return {}
  if (!isRecordOf(isString)(raw)) throw new Error("publicEnv must be an object of name to string")
  return { ...raw }
}

function parseSecrets(raw: unknown): string[] {
  if (raw === undefined) return []
  if (!isArrayOf(isString)(raw)) throw new Error("secrets must be a list of secret names")
  const seen = new Set<string>()
  for (const name of raw) {
    const problem = secretNameProblem(name)
    if (problem !== undefined) throw new Error(problem)
    if (seen.has(name)) throw new Error(`${name} is listed twice in secrets`)
    seen.add(name)
  }
  return [...raw]
}

function optionalPublicValue(raw: Record<string, unknown>, key: string): string | undefined {
  const value = raw[key]
  return value === undefined ? undefined : nonEmptyString(value, key)
}

function optionalSourceParts(raw: unknown): number | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 1000) {
    throw new Error("sourceParts must be a whole number from 1 to 1000")
  }
  return raw
}

/** A kind this image does not know is refused: installing as usual would drop the protection asked for. */
function optionalInstall(raw: unknown): "locked" | undefined {
  if (raw === undefined || raw === "locked") return raw
  throw new Error('install must be "locked" when it is set')
}

/** Reads and checks a manifest object, throwing the first problem by field name. */
export function parseManifest(raw: unknown): BuildManifest {
  if (!isJsonObject(raw)) throw new Error("The build manifest is not a JSON object")
  const apiUrl = optionalPublicValue(raw, "apiUrl")
  const anonKey = optionalPublicValue(raw, "anonKey")
  const uploadUrl = optionalPublicValue(raw, "uploadUrl")
  const sourceParts = optionalSourceParts(raw["sourceParts"])
  const install = optionalInstall(raw["install"])
  return {
    build: parseBuild(raw["build"]),
    ...(install !== undefined && { install }),
    ...(apiUrl !== undefined && { apiUrl }),
    ...(anonKey !== undefined && { anonKey }),
    ...(uploadUrl !== undefined && { uploadUrl }),
    ...(sourceParts !== undefined && { sourceParts }),
    publicEnv: parsePublicEnv(raw["publicEnv"]),
    secrets: parseSecrets(raw["secrets"]),
  }
}

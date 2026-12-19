/**
 * `build.publicEnv` in supatype.config.ts: the shape check and the rules for a public value, shared
 * with the Cloud compile image. What a value may be is decided in `@supatype/types` (public-env.ts).
 */
import { isJsonObject, isString } from "@supatype/shared"
import {
  ENVIRONMENT_NAME,
  isPublicEnvDeclaration,
  publicEnvFor,
  publicEnvProblems,
  type PublicEnvDeclaration,
} from "@supatype/types"
import { objectAt } from "./ast-read.js"

/** Why one value is not a string or a map of environment name to string, said by config key. */
function shapeProblem(name: string, value: unknown, filename: string): string | undefined {
  const at = `${filename}: build.publicEnv.${name}`
  if (isString(value)) return undefined
  if (!isJsonObject(value)) return `${at} must be a string, or a map of environment name to string`
  for (const [environment, entry] of Object.entries(value)) {
    if (!ENVIRONMENT_NAME.test(environment)) return `${at}: "${environment}" is not an environment name (lower case letters, digits, "-" and "_")`
    if (!isString(entry)) return `${at}.${environment} must be a string`
  }
  return undefined
}

/** Throws the first reason `section` is not a `build.publicEnv`, for a section {@link isPublicEnvDeclaration} refused. */
function refuseShape(section: Record<string, unknown>, filename: string): never {
  for (const [name, value] of Object.entries(section)) {
    const problem = shapeProblem(name, value, filename)
    if (problem !== undefined) throw new Error(problem)
  }
  throw new Error(`${filename}: build.publicEnv is not a map of name to value`)
}

/** The environments a declaration names in its maps; production when it names none, so a plain value is still checked. */
function namedEnvironments(declared: PublicEnvDeclaration): string[] {
  const names = new Set(Object.values(declared).flatMap((entry) => (isString(entry) ? [] : Object.keys(entry))))
  return names.size > 0 ? [...names] : ["production"]
}

/**
 * `build.publicEnv`, when set, is checked: its shape, then every name and value for every environment
 * it names against the rules for a public value. Throws one error listing each refusal by config key,
 * never repeating a value. Nothing serves the values when the server publishes no public env, so that
 * is refused too rather than left to look like it worked.
 */
export function validateBuildPublicEnv(cfg: Readonly<Record<string, unknown>>, filename: string): void {
  const section = objectAt(cfg, "build")?.["publicEnv"]
  if (section === undefined) return
  if (!isJsonObject(section)) throw new Error(`${filename}: build.publicEnv must be an object of name to value, as in { MAPS_KEY: "abc" }`)
  if (!isPublicEnvDeclaration(section)) refuseShape(section, filename)
  const declared = section
  const lines = new Set<string>()
  for (const environment of namedEnvironments(declared)) {
    for (const problem of publicEnvProblems(publicEnvFor(declared, environment))) {
      lines.add(problem.name === "" ? `build.publicEnv ${problem.reason}` : `build.publicEnv.${problem.name} ${problem.reason}`)
    }
  }
  if (lines.size > 0) throw new Error(`${filename}: ${[...lines].join("; ")}`)
  if (Object.keys(declared).length > 0 && objectAt(cfg, "server")?.["public_env"] === false) {
    throw new Error(`${filename}: build.publicEnv is set but server.public_env is false, so nothing would serve the values`)
  }
}

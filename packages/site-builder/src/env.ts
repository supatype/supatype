/**
 * The environment a site build runs with: the container's own environment with every platform
 * secret removed, the public build values from the manifest, and only the build secrets the manifest
 * declares and Cloud mounted as files.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { FRONTEND_PUBLIC_PREFIXES, prefixedPublicEnv, publicEnvProblems, publicEnvRefusal, secretLookingReason } from "@supatype/types"
import { isServiceRoleName, secretNameProblem, type BuildManifest } from "./manifest.js"

export interface BuildEnvInput {
  baseEnv: NodeJS.ProcessEnv
  manifest: BuildManifest
  secrets: Readonly<Record<string, string>>
}

/** True for a container variable a build must never inherit: platform values and service role keys. */
export function isPlatformEnvName(name: string): boolean {
  const upper = name.toUpperCase()
  return upper.startsWith("SUPATYPE_") || isServiceRoleName(upper)
}

/** The base environment with platform values and service role keys removed. Does not mutate it. */
export function filterBaseEnv(baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(baseEnv)) {
    if (value === undefined || isPlatformEnvName(name)) continue
    out[name] = value
  }
  return out
}

/** Reads only the declared secret files from `secretsDir`, by name. Undeclared files are never read. */
export function readDeclaredSecrets(secretsDir: string, declared: readonly string[]): Record<string, string> {
  const secrets: Record<string, string> = {}
  for (const name of declared) {
    const problem = secretNameProblem(name)
    if (problem !== undefined) throw new Error(problem)
    try {
      secrets[name] = readFileSync(join(secretsDir, name), "utf8")
    } catch {
      throw new Error(`${name}: declared build secret is not mounted in ${secretsDir}`)
    }
  }
  return secrets
}

function refuseSecretLooking(label: string, value: string, secretValues: readonly string[]): void {
  const reason = secretLookingReason(value, secretValues)
  if (reason !== undefined) throw new Error(`${label} ${reason}, so it is refused as a public build value`)
}

function setPrefixed(vars: Record<string, string>, suffix: string, value: string): void {
  vars[`SUPATYPE_${suffix}`] = value
  for (const prefix of FRONTEND_PUBLIC_PREFIXES) vars[`${prefix}SUPATYPE_${suffix}`] = value
}

/** The public values as build variables, refusing service role keys, secret values and bad names. */
export function publicBuildVars(manifest: BuildManifest, secretValues: readonly string[] = []): Record<string, string> {
  const vars: Record<string, string> = {}
  if (manifest.apiUrl !== undefined) {
    refuseSecretLooking("apiUrl", manifest.apiUrl, secretValues)
    setPrefixed(vars, "URL", manifest.apiUrl)
  }
  if (manifest.anonKey !== undefined) {
    refuseSecretLooking("anonKey", manifest.anonKey, secretValues)
    setPrefixed(vars, "ANON_KEY", manifest.anonKey)
  }
  const problems = publicEnvProblems(manifest.publicEnv, secretValues)
  if (problems.length > 0) throw new Error(publicEnvRefusal(problems))
  return { ...vars, ...prefixedPublicEnv(manifest.publicEnv) }
}

/** The complete build environment. Only declared secrets from `secrets` are ever read into it. */
export function buildEnv(input: BuildEnvInput): NodeJS.ProcessEnv {
  const { baseEnv, manifest, secrets } = input
  const declared: Record<string, string> = {}
  for (const name of manifest.secrets) {
    const value = secrets[name]
    if (value === undefined) throw new Error(`${name}: declared build secret was not loaded`)
    const problem = secretNameProblem(name)
    if (problem !== undefined) throw new Error(problem)
    declared[name] = value
  }
  const publicVars = publicBuildVars(manifest, Object.values(declared))
  for (const name of Object.keys(declared)) {
    if (Object.hasOwn(publicVars, name)) throw new Error(`${name}: a build secret cannot also be a public build value`)
  }
  return { ...filterBaseEnv(baseEnv), ...publicVars, ...declared }
}

const MIN_SECRET_LINE = 4

/** Non-empty secret values and their non-trivial lines, longest first, without duplicates. */
function secretFragments(secretValues: readonly string[]): string[] {
  const fragments = new Set<string>()
  for (const value of secretValues) {
    if (value === "") continue
    fragments.add(value)
    for (const line of value.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (trimmed.length < MIN_SECRET_LINE) continue
      fragments.add(line)
      fragments.add(trimmed)
    }
  }
  return [...fragments].sort((a, b) => b.length - a.length)
}

/** `text` with every non-empty secret value and non-trivial secret line replaced by `***`. Pure. */
export function redactSecrets(text: string, secretValues: readonly string[]): string {
  return secretFragments(secretValues).reduce((out, secret) => out.split(secret).join("***"), text)
}

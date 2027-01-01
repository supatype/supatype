/**
 * Reads every per-function env file and the service-role key file before any handler is imported,
 * keeps their values in the supervisor only, and makes the files unreadable to function code.
 *
 * The files are unreadable in one of two ways:
 * - A static read deny (the self-host image and CLI), with the launcher passing the per-function
 *   values in a startup snapshot because the deny applies to this process too.
 * - A permission revocation of a scoped read grant (Cloud mounts `/function-env` as its own read
 *   path), after the values have been read into memory. Deno revokes every grant that covers the
 *   revoked path, so a path nested inside a granted parent is not revoked: the parent grant would
 *   be removed with it. If a secret file with content would still be readable, startup fails.
 */
import { parseEnvText } from "./dotenv.ts"
import { runtime, type RuntimePermissionState } from "./runtime.ts"
import {
  collectFunctionEnvSnapshot,
  functionManagedEnvPath,
  isFunctionDotenvFile,
  isFunctionManagedFile,
  managedEnvDir,
  mergeEnvSnapshots,
  parseEnvSnapshotText,
  parseFunctionEnv,
  parseManagedEnvText,
  snapshotPath,
  type FunctionEnvSnapshot,
} from "./secret-env.ts"

export const ENV_SNAPSHOT_VAR = "SUPATYPE_FUNCTION_ENV_SNAPSHOT"

export interface PreparedSecrets {
  /** The service-role key, from the snapshot, the file, or the environment. */
  serviceRoleKey: string
  /** The merged ctx.env for `fnName`: live shared files, startup-cached per-function files. */
  envFor(fnName: string): Promise<Record<string, string>>
}

export interface PrepareSecretsOptions {
  functionsDir: string
  sharedEnvPath: string
  managedEnvPath: string
  logError(message: string): void
}

function takeSnapshotEnv(): FunctionEnvSnapshot {
  const raw = runtime.env.get(ENV_SNAPSHOT_VAR)
  if (raw === undefined) return {}
  runtime.env.delete(ENV_SNAPSHOT_VAR)
  return parseEnvSnapshotText(raw)
}

async function readTextOrUndefined(path: string): Promise<string | undefined> {
  try {
    return await runtime.fs.readTextFile(path)
  } catch {
    return undefined
  }
}

async function readEnvFile(path: string): Promise<Record<string, string>> {
  const text = await readTextOrUndefined(path)
  return text === undefined ? {} : parseEnvText(text)
}

async function readManagedEnvFile(path: string): Promise<Record<string, string>> {
  const text = await readTextOrUndefined(path)
  return text === undefined ? {} : parseManagedEnvText(text)
}

async function permissionState(path: string): Promise<RuntimePermissionState> {
  try {
    return await runtime.permissions.readState(path)
  } catch {
    return "denied"
  }
}

function parentDir(path: string): string | undefined {
  const trimmed = path.replace(/[\\/]+$/, "")
  const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"))
  if (slash < 0) return undefined
  if (slash === 0) return trimmed[0] === "/" ? "/" : undefined
  const parent = trimmed.slice(0, slash)
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}${trimmed.includes("\\") ? "\\" : "/"}`
  return parent
}

function comparable(path: string): string {
  return path.replaceAll("\\", "/").replace(/\/+$/, "")
}

function overlaps(a: string, b: string): boolean {
  if (a === "" || b === "") return false
  const [x, y] = [`${comparable(a)}/`, `${comparable(b)}/`]
  return x.startsWith(y) || y.startsWith(x)
}

function runtimeDir(): string {
  const path = decodeURIComponent(new URL("./", import.meta.url).pathname)
  return runtime.os === "windows" && /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path
}

async function revokeExact(path: string): Promise<void> {
  const state = await permissionState(path)
  if (state !== "granted") return
  // Revoking a path inside a granted parent removes the parent grant too in Deno 2.7, which would
  // take the functions root or the project with it. Only revoke a path that is its own top grant.
  const parent = parentDir(path)
  if (parent !== undefined && (await permissionState(parent)) === "granted") return
  try {
    await runtime.permissions.revokeRead(path)
  } catch {
    // Verified by the caller after every revocation.
  }
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await runtime.fs.stat(path)
    return true
  } catch {
    return false
  }
}

async function readKeyFile(path: string, logError: (message: string) => void): Promise<string> {
  try {
    return (await runtime.fs.readTextFile(path)).trim()
  } catch (err) {
    logError(`No function is given the service-role key: could not read ${path} (${err instanceof Error ? err.message : String(err)})`)
    return ""
  }
}

interface SecretFiles {
  dotenvPaths: readonly string[]
  managedPaths: readonly string[]
  keyFile: string
}

async function listMatching(dir: string, accept: (name: string) => boolean): Promise<string[]> {
  if (dir === "") return []
  try {
    const entries = await Array.fromAsync(runtime.fs.readDir(dir))
    return entries.filter((entry) => accept(entry.name)).map((entry) => snapshotPath(`${dir}/${entry.name}`))
  } catch {
    return []
  }
}

async function protectSecretFiles(options: PrepareSecretsOptions, files: SecretFiles): Promise<void> {
  const managedDir = managedEnvDir(options.managedEnvPath)
  const listedDotenv = await listMatching(options.functionsDir, isFunctionDotenvFile)
  const listedManaged = await listMatching(managedDir, isFunctionManagedFile)
  const protectedDir = managedDir !== "" &&
    (files.managedPaths.length > 0 || listedManaged.length > 0 ||
      (files.keyFile !== "" && comparable(files.keyFile).startsWith(`${comparable(managedDir)}/`)))
  const canRevokeDir = protectedDir &&
    !overlaps(managedDir, options.functionsDir) &&
    !overlaps(managedDir, options.sharedEnvPath) &&
    !overlaps(managedDir, runtimeDir())
  if (canRevokeDir) await revokeExact(managedDir)
  const allFiles = new Set([
    ...files.dotenvPaths,
    ...files.managedPaths,
    ...listedDotenv,
    ...listedManaged,
    ...(files.keyFile === "" ? [] : [files.keyFile]),
  ])
  for (const path of allFiles) await revokeExact(path)
  for (const path of allFiles) {
    if ((await permissionState(path)) !== "granted") continue
    if (await fileExists(path)) {
      throw new Error(
        `Function secret file is readable by function code: ${path}. ` +
          "Run the worker through entrypoint.sh or the CLI (which deny and snapshot it), or scope --allow-read so it is a separate top-level path.",
      )
    }
  }
}

async function collectFromDisk(snapshot: FunctionEnvSnapshot, options: PrepareSecretsOptions): Promise<FunctionEnvSnapshot> {
  const disk = await collectFunctionEnvSnapshot((name) => runtime.env.get(name), {
    functionsDir: options.functionsDir,
    managedDir: managedEnvDir(options.managedEnvPath),
  })
  return mergeEnvSnapshots(disk, snapshot)
}

async function resolveServiceRoleKey(
  merged: FunctionEnvSnapshot,
  keyFile: string,
  keyEnv: string,
  logError: (message: string) => void,
): Promise<string> {
  if (keyFile === "") return (merged.serviceRoleKey ?? keyEnv).trim()
  if (merged.serviceRoleKey !== undefined) return merged.serviceRoleKey.trim()
  return await readKeyFile(keyFile, logError)
}

export async function prepareFunctionSecrets(options: PrepareSecretsOptions): Promise<PreparedSecrets> {
  const snapshot = takeSnapshotEnv()
  const merged = await collectFromDisk(snapshot, options)
  const keyEnv = runtime.env.get("SUPATYPE_SERVICE_ROLE_KEY") ?? ""
  if (keyEnv) runtime.env.delete("SUPATYPE_SERVICE_ROLE_KEY")
  const keyFile = (runtime.env.get("SUPATYPE_SERVICE_ROLE_KEY_FILE") ?? "").trim()
  const serviceRoleKey = await resolveServiceRoleKey(merged, keyFile, keyEnv, options.logError)
  const sharedBefore = await readTextOrUndefined(options.sharedEnvPath) ?? ""
  const managedSharedBefore = options.managedEnvPath === "" ? "" : await readTextOrUndefined(options.managedEnvPath) ?? ""
  await protectSecretFiles(options, {
    dotenvPaths: Object.keys(merged.dotenv ?? {}),
    managedPaths: Object.keys(merged.managed ?? {}),
    keyFile,
  })

  const sharedLive = (await permissionState(options.sharedEnvPath)) === "granted"
  const managedLive = options.managedEnvPath !== "" && (await permissionState(options.managedEnvPath)) === "granted"
  const dotenvFiles = merged.dotenv ?? {}
  const managedFiles = merged.managed ?? {}

  return {
    serviceRoleKey,
    async envFor(fnName: string): Promise<Record<string, string>> {
      const shared = sharedLive ? await readEnvFile(options.sharedEnvPath) : parseEnvText(sharedBefore)
      const managed = options.managedEnvPath === ""
        ? {}
        : managedLive
        ? await readManagedEnvFile(options.managedEnvPath)
        : parseManagedEnvText(managedSharedBefore)
      const dotenvPath = snapshotPath(`${options.functionsDir}/.env.${fnName}.local`)
      const managedPath = snapshotPath(functionManagedEnvPath(options.managedEnvPath, fnName))
      return { ...shared, ...managed, ...parseFunctionEnv(dotenvFiles[dotenvPath], managedFiles[managedPath]) }
    },
  }
}

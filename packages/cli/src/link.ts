import { DEFAULT_API_URL, trimApiUrl } from "./api-url.js"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { writeOwnerOnlyFile } from "./service-role-key-file.js"
import { isNumber, isOneOf, isRecordOf, isShape, isString, optional, type Guard } from "@supatype/shared"
import { readJsonFileOrThrow } from "./json-file.js"
import { warn } from "./ui/messages.js"

export const LINK_VERSION = 1 as const
export const LINK_FILE = ".supatype/link.json"
export const LEGACY_CLOUD_FILE = ".supatype/cloud.json"
export const LEGACY_LINKED_FILE = ".supatype/linked.json"

export type ProjectLinkKind = "cloud" | "self-host" | "local"

export interface EnvironmentTarget {
  name: string
  apiUrl: string
  token?: string
  linkedAt: string
}

export interface ProjectLink {
  version: typeof LINK_VERSION
  kind: ProjectLinkKind
  projectRef: string
  /**
   * Cloud only: the ref Cloud keeps for the project, which the dashboard and the API call it by.
   * `projectRef` above is the slug the link names the project by. Recorded when the project is
   * linked; a link made before that has none, and it is looked up from Cloud as it always was.
   */
  ref?: string
  defaultEnvironment: string
  /** Access token (cloud user JWT) or self-host SERVICE_ROLE_KEY. */
  token?: string
  /** Cloud auth refresh token, used to renew short-lived access JWTs. */
  refreshToken?: string
  orgId?: string | undefined
  cloudApiUrl?: string
  /** When the link was made. Never read, and absent from a hand-written link. */
  linkedAt?: string
  environments: Record<string, EnvironmentTarget>
}

export interface LocalEnvironment {
  target: "local"
  apiUrl: string
  databaseUrl: string
  projectRef: string
  kongPort: number
  provider: "docker" | "native"
}

export interface BranchContext {
  mode: "branch"
  branchId: string
  apiUrl: string
  token?: string | undefined
}

interface LegacyCloudFile {
  apiUrl?: string
  token?: string
  projectSlug?: string
  orgId?: string
}

interface LegacyLinkedFile {
  ref?: string
  orgId?: string
}

const isEnvironmentTarget: Guard<EnvironmentTarget> = isShape({
  name: isString,
  apiUrl: isString,
  token: optional(isString),
  linkedAt: isString,
})

const isProjectLink: Guard<ProjectLink> = isShape({
  version: isOneOf([LINK_VERSION]),
  kind: isOneOf(["cloud", "self-host", "local"] as const),
  projectRef: isString,
  ref: optional(isString),
  defaultEnvironment: isString,
  token: optional(isString),
  refreshToken: optional(isString),
  orgId: optional(isString),
  cloudApiUrl: optional(isString),
  linkedAt: optional(isString),
  environments: isRecordOf(isEnvironmentTarget),
})

const isLocalEnvironment: Guard<LocalEnvironment> = isShape({
  target: isOneOf(["local"] as const),
  apiUrl: isString,
  databaseUrl: isString,
  projectRef: isString,
  kongPort: isNumber,
  provider: isOneOf(["docker", "native"] as const),
})

/** `.supatype/branch.json`: the branch a directory is pointed at. */
export const isBranchContext: Guard<BranchContext> = isShape({
  mode: isOneOf(["branch"] as const),
  branchId: isString,
  apiUrl: isString,
  token: optional(isString),
})

const isLegacyCloudFile: Guard<LegacyCloudFile> = isShape({
  apiUrl: optional(isString),
  token: optional(isString),
  projectSlug: optional(isString),
  orgId: optional(isString),
})

const isLegacyLinkedFile: Guard<LegacyLinkedFile> = isShape({ ref: optional(isString), orgId: optional(isString) })

export function writeLocalEnvironment(cwd: string, env: LocalEnvironment): void {
  const dir = resolve(cwd, ".supatype")
  mkdirSync(dir, { recursive: true })
  writeFileSync(resolve(dir, "environment.json"), `${JSON.stringify(env, null, 2)}\n`, "utf8")
}

export function loadLocalEnvironment(cwd: string): LocalEnvironment | null {
  const path = resolve(cwd, ".supatype/environment.json")
  if (!existsSync(path)) return null
  return readJsonFileOrThrow(path, isLocalEnvironment, "a local environment")
}

export function linkPath(cwd: string): string {
  return resolve(cwd, LINK_FILE)
}

export function loadProjectLink(cwd: string): ProjectLink | null {
  migrateLegacyLinkFiles(cwd)
  const path = linkPath(cwd)
  if (!existsSync(path)) return null
  return readJsonFileOrThrow(path, isProjectLink, "a project link")
}

export function saveProjectLink(cwd: string, link: ProjectLink): void {
  // The link can hold a Cloud login, so it is readable by its owner alone.
  writeOwnerOnlyFile(linkPath(cwd), `${JSON.stringify(link, null, 2)}\n`)
}

export function isProjectLinked(cwd: string): boolean {
  const link = loadProjectLink(cwd)
  return Boolean(link?.projectRef && Object.keys(link.environments).length > 0)
}

export function resolveEnvironmentName(link: ProjectLink, envFlag?: string): string {
  if (envFlag?.trim()) return envFlag.trim()
  return link.defaultEnvironment || "production"
}

export function getEnvironmentTarget(link: ProjectLink, envName: string): EnvironmentTarget | null {
  return link.environments[envName] ?? null
}

export function resolveEnvironmentToken(link: ProjectLink, env: EnvironmentTarget): string | undefined {
  return env.token ?? link.token
}

/** How a link names its host in a message. */
function kindLabel(kind: ProjectLinkKind): string {
  return kind === "cloud" ? "Supatype Cloud" : kind === "self-host" ? "self-host" : "local"
}

/** A folder holds one link; this is raised when another project or kind of host would share it. */
export class LinkConflictError extends Error {
  constructor(existing: ProjectLink) {
    const where = existing.cloudApiUrl ?? Object.values(existing.environments)[0]?.apiUrl
    super(
      `This folder is already linked to the ${kindLabel(existing.kind)} project "${existing.projectRef}"` +
        `${where === undefined ? "" : ` (${where})`}. A folder holds one link. ` +
        "Run `supatype unlink` to remove it, or pass --force to replace it.",
    )
    this.name = "LinkConflictError"
  }
}

/**
 * The link to build on: `existing` when it is for the same project on the same kind of host,
 * nothing under `force` (a fresh link), and a LinkConflictError otherwise.
 */
function linkToBuildOn(
  existing: ProjectLink | null | undefined,
  target: { kind: ProjectLinkKind; projectRef: string },
  force: boolean | undefined,
): ProjectLink | null {
  if (!existing || force === true) return null
  if (existing.kind !== target.kind || existing.projectRef !== target.projectRef) throw new LinkConflictError(existing)
  return existing
}

/** Throws a LinkConflictError when linking `target` would share the folder's link with another project or host. */
export function assertLinkCompatible(
  existing: ProjectLink | null | undefined,
  target: { kind: ProjectLinkKind; projectRef: string },
  force: boolean | undefined,
): void {
  linkToBuildOn(existing, target, force)
}

/** What `supatype unlink` took away: the link it held, and each file it deleted. */
export interface UnlinkResult {
  link: ProjectLink | null
  removed: string[]
}

/** Removes the folder's link and any legacy cloud.json / linked.json, without migrating them first. */
export function unlinkProject(cwd: string): UnlinkResult {
  let link: ProjectLink | null = null
  try {
    link = existsSync(linkPath(cwd)) ? readJsonFileOrThrow(linkPath(cwd), isProjectLink, "a project link") : null
  } catch {
    link = null
  }
  const removed: string[] = []
  for (const file of [LINK_FILE, LEGACY_CLOUD_FILE, LEGACY_LINKED_FILE]) {
    const path = resolve(cwd, file)
    if (!existsSync(path)) continue
    rmSync(path)
    removed.push(file)
  }
  return { link, removed }
}

/** The link as a person reads it: its host and project. */
export function describeLink(link: ProjectLink): string {
  return `${kindLabel(link.kind)} project "${link.projectRef}"`
}

let migrationWarned = false

/** Merge legacy cloud.json + linked.json into link.json once. */
export function migrateLegacyLinkFiles(cwd: string): void {
  const target = linkPath(cwd)
  if (existsSync(target)) return

  const cloudPath = resolve(cwd, LEGACY_CLOUD_FILE)
  const linkedPath = resolve(cwd, LEGACY_LINKED_FILE)
  const hasCloud = existsSync(cloudPath)
  const hasLinked = existsSync(linkedPath)
  if (!hasCloud && !hasLinked) return

  let cloud: LegacyCloudFile | null = null
  let linked: LegacyLinkedFile | null = null

  if (hasCloud) {
    cloud = readJsonFileOrThrow(cloudPath, isLegacyCloudFile, "a cloud link")
  }
  if (hasLinked) {
    linked = readJsonFileOrThrow(linkedPath, isLegacyLinkedFile, "a linked project")
  }

  const projectRef = cloud?.projectSlug ?? linked?.ref
  if (!projectRef || !cloud?.token) {
    return
  }

  const now = new Date().toISOString()
  const link: ProjectLink = {
    version: LINK_VERSION,
    kind: "cloud",
    projectRef,
    defaultEnvironment: "production",
    token: cloud.token,
    cloudApiUrl: cloud.apiUrl ?? DEFAULT_API_URL,
    linkedAt: now,
    environments: {
      production: {
        name: "production",
        apiUrl: cloud.apiUrl ?? DEFAULT_API_URL,
        linkedAt: now,
      },
    },
    ...(cloud.orgId !== undefined
      ? { orgId: cloud.orgId }
      : linked?.orgId !== undefined
        ? { orgId: linked.orgId }
        : {}),
  }

  saveProjectLink(cwd, link)

  if (!migrationWarned) {
    migrationWarned = true
    warn(
      "Migrated .supatype/cloud.json → .supatype/link.json (legacy files kept; remove manually when ready).",
    )
  }
}

export function createSelfHostLink(params: {
  projectRef: string
  apiUrl: string
  token: string
  envName?: string
  existing?: ProjectLink | null
  /** Replace a link to another project or host with this one, instead of refusing. */
  force?: boolean
}): ProjectLink {
  const envName = params.envName ?? "production"
  const existing = linkToBuildOn(params.existing, { kind: "self-host", projectRef: params.projectRef }, params.force)
  const now = new Date().toISOString()
  const env: EnvironmentTarget = {
    name: envName,
    apiUrl: trimApiUrl(params.apiUrl),
    token: params.token,
    linkedAt: now,
  }

  if (existing) {
    return {
      ...existing,
      defaultEnvironment: existing.defaultEnvironment || envName,
      linkedAt: now,
      environments: {
        ...existing.environments,
        [envName]: env,
      },
    }
  }

  return {
    version: LINK_VERSION,
    kind: "self-host",
    projectRef: params.projectRef,
    defaultEnvironment: envName,
    token: params.token,
    linkedAt: now,
    environments: { [envName]: env },
  }
}

export function createCloudLink(params: {
  projectRef: string
  /** The ref Cloud keeps for the project; an updated link for the same project keeps the one it has. */
  ref?: string
  cloudApiUrl: string
  token: string
  refreshToken?: string
  orgId?: string | undefined
  environments?: Array<{ name: string; apiUrl: string }>
  existing?: ProjectLink | null
  /** Replace a link to another project or host with this one, instead of refusing. */
  force?: boolean
}): ProjectLink {
  const existing = linkToBuildOn(params.existing, { kind: "cloud", projectRef: params.projectRef }, params.force)
  const now = new Date().toISOString()
  const envMap: Record<string, EnvironmentTarget> = {}
  const envs = params.environments?.length
    ? params.environments
    : [{ name: "production", apiUrl: params.cloudApiUrl }]

  for (const e of envs) {
    envMap[e.name] = {
      name: e.name,
      apiUrl: trimApiUrl(e.apiUrl),
      linkedAt: now,
    }
  }

  const refreshToken = params.refreshToken ?? existing?.refreshToken
  const ref = params.ref ?? existing?.ref

  return {
    version: LINK_VERSION,
    kind: "cloud",
    projectRef: params.projectRef,
    ...(ref !== undefined ? { ref } : {}),
    defaultEnvironment: "production",
    token: params.token,
    cloudApiUrl: trimApiUrl(params.cloudApiUrl),
    linkedAt: now,
    environments: existing ? { ...existing.environments, ...envMap } : envMap,
    ...(params.orgId !== undefined ? { orgId: params.orgId } : {}),
    ...(refreshToken !== undefined ? { refreshToken } : {}),
  }
}

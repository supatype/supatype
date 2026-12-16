/**
 * `supatype site source push`: packing the project's site source and sending it to the linked
 * Supatype Cloud environment so Cloud builds can run from it.
 */
import { relative, resolve } from "node:path"
import { isBoolean, isNumber, isShape, isString, optional } from "@supatype/shared"
import { detectPackageManager, resolveAppConfig, type PackageManager } from "./app/framework.js"
import type { AppFramework } from "./config.js"
import { loadConfig } from "./config.js"
import { projectRootFromConfig, type SupatypeProjectConfig } from "./project-config.js"
import { projectRequest, resolveTarget } from "./resolve-target.js"
import { packSiteSourceDir } from "./site-source-pack.js"
import { targetFetch } from "./target-client.js"

/** Build settings Cloud needs to run the CLI's builder without reading supatype.config.ts. */
export interface SiteBuildSettings {
  framework: AppFramework
  packageManager: PackageManager
  buildCommand: string
  outputDirectory: string
  directory: string
  spa: boolean
}

const isPushedSiteSource = isShape({
  sourceSha256: isString,
  fileCount: optional(isNumber),
  sizeBytes: optional(isNumber),
  approved: optional(isBoolean),
  pendingApproval: optional(isBoolean),
})

export interface SiteSourcePushed {
  sourceSha256: string
  fileCount: number
  sizeBytes: number
  compressedBytes: number
  build: SiteBuildSettings
  approved?: boolean
  pendingApproval?: boolean
}

export interface SiteSourcePushOptions {
  env?: string | undefined
  dir?: string | undefined
}

const SOURCE_PUSH_TIMEOUT_MS = 120_000

function posixRelative(value: string): string {
  const normalised = value.replaceAll("\\", "/").replace(/^\.\/+/, "").replace(/\/+$/, "")
  return normalised === "" ? "." : normalised
}

/** The build manifest for the project's config, with paths relative to the packed project root. */
export function siteBuildSettings(cwd: string, config: SupatypeProjectConfig): SiteBuildSettings {
  const app = resolveAppConfig(config.build, cwd)
  const directory = posixRelative(config.build?.directory?.trim() || ".")
  const outputDirectory = config.build?.outputDirectory ?? posixRelative(relative(app.directory, app.outputDirectory))
  return {
    framework: app.framework,
    packageManager: detectPackageManager(app.directory),
    buildCommand: app.buildCommand,
    outputDirectory: posixRelative(outputDirectory),
    directory,
    spa: app.spa,
  }
}

function sourceDirectory(cwd: string, config: SupatypeProjectConfig, opts: SiteSourcePushOptions): string {
  return opts.dir !== undefined ? resolve(cwd, opts.dir) : projectRootFromConfig(config, cwd)
}

/** Pack the site source, then PUT it with its build settings to `/projects/:ref/site/source`. */
export async function pushSiteSource(cwd: string, opts: SiteSourcePushOptions = {}): Promise<SiteSourcePushed> {
  const target = resolveTarget(cwd, { env: opts.env })
  if (target.mode !== "cloud") {
    throw new Error("supatype site source push is for a project linked to Supatype Cloud. Link it with: supatype link")
  }
  const config = loadConfig(cwd, { local: false })
  const packed = packSiteSourceDir(sourceDirectory(cwd, config, opts))
  const build = siteBuildSettings(cwd, config)
  const body = { sourceBase64: packed.gz.toString("base64"), build }
  const request = { ...projectRequest(target, "PUT", "/site/source", body), timeoutMs: SOURCE_PUSH_TIMEOUT_MS }
  const answer = await targetFetch(target.apiBaseUrl, target.apiPrefix, request, isPushedSiteSource)
  return {
    sourceSha256: answer.sourceSha256,
    fileCount: answer.fileCount ?? packed.files.length,
    sizeBytes: answer.sizeBytes ?? packed.uncompressedBytes,
    compressedBytes: packed.gz.length,
    build,
    ...(answer.approved !== undefined && { approved: answer.approved }),
    ...(answer.pendingApproval !== undefined && { pendingApproval: answer.pendingApproval }),
  }
}

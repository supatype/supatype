/**
 * Turning the manifest's build settings into the plan a local `supatype deploy` would run:
 * framework detection and defaults come from the CLI's own framework module, never a copy here.
 */
import { isAbsolute, resolve } from "node:path"
import { isOneOf, pathInside } from "@supatype/shared"
import { detectPackageManager, resolveAppConfig, validateStaticMode } from "@supatype/cli/framework"
import type { BuildPackageManager, BuildSettings } from "./manifest.js"

export const APP_FRAMEWORKS = ["nextjs", "astro", "vite", "remix-spa", "sveltekit", "nuxt", "static"] as const
export type AppFramework = (typeof APP_FRAMEWORKS)[number]
const isAppFramework = isOneOf(APP_FRAMEWORKS)

export interface BuildPlan {
  sourceRoot: string
  appDir: string
  framework: AppFramework
  buildCommand: string
  outputDir: string
  spa: boolean
  packageManager: BuildPackageManager
}

const CONTROL = /[\u0000-\u001f\u007f]/

function cleanRelative(value: string, label: string): string {
  if (value === "" || CONTROL.test(value) || value.includes("\\") || isAbsolute(value) || /^[A-Za-z]:/.test(value)) {
    throw new Error(`${label} must be a relative POSIX path inside the source tree`)
  }
  const segments = value.split("/").filter((segment) => segment !== ".")
  if (segments.length === 0) return "."
  if (segments.some((segment) => segment === "" || segment === "..")) {
    throw new Error(`${label} must be a relative POSIX path inside the source tree`)
  }
  return segments.join("/")
}

/** Resolves a build path against `root`, refusing anything that would land outside it. */
export function resolveInsideSource(root: string, relative: string, label: string): string {
  const base = resolve(root)
  const target = resolve(base, cleanRelative(relative, label))
  if (target !== base && !pathInside(base, target)) throw new Error(`${label} must be inside the source tree`)
  return target
}

/** The public output directory path, checked against the source root it was built in. */
export function resolveOutputDirectory(sourceRoot: string, outputDirectory: string): string {
  const root = resolve(sourceRoot)
  const target = resolve(outputDirectory)
  if (target !== root && !pathInside(root, target)) throw new Error("build.outputDirectory must be inside the source tree")
  return target
}

function checkFramework(value: string | undefined): AppFramework | undefined {
  if (value === undefined) return undefined
  if (!isAppFramework(value)) throw new Error(`build.framework "${value}" is not a known framework`)
  return value
}

function resolvePackageManager(settings: BuildSettings, appDir: string): BuildPackageManager {
  return settings.packageManager ?? detectPackageManager(appDir)
}

/** Resolves framework, app directory, build command, output directory and package manager. */
export function resolveBuildPlan(settings: BuildSettings, sourceRoot: string): BuildPlan {
  const root = resolve(sourceRoot)
  if (settings.directory !== undefined) resolveInsideSource(root, settings.directory, "build.directory")
  if (settings.outputDirectory !== undefined) cleanRelative(settings.outputDirectory, "build.outputDirectory")
  const framework = checkFramework(settings.framework)
  const config = {
    ...(framework !== undefined && { framework }),
    ...(settings.directory !== undefined && { directory: settings.directory }),
    ...(settings.buildCommand !== undefined && { buildCommand: settings.buildCommand }),
    ...(settings.outputDirectory !== undefined && { outputDirectory: settings.outputDirectory }),
    ...(settings.spa !== undefined && { spa: settings.spa }),
  }
  const resolved = resolveAppConfig(config, root)
  const outputDir = resolveOutputDirectory(root, resolved.outputDirectory)
  const staticProblem = validateStaticMode(resolved.framework, resolved.directory)
  if (staticProblem !== null) throw new Error(staticProblem)
  return {
    sourceRoot: root,
    appDir: resolved.directory,
    framework: resolved.framework,
    buildCommand: resolved.buildCommand,
    outputDir,
    spa: resolved.spa,
    packageManager: resolvePackageManager(settings, resolved.directory),
  }
}

/** The build command split the way `supatype deploy` runs it: whitespace separated parts. */
export function splitBuildCommand(command: string): string[] {
  return command.split(" ").filter((part) => part !== "")
}

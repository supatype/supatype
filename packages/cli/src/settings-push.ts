/**
 * The settings step of `supatype push` to a Cloud target: send the app MCP, publishing, realtime
 * and hosted site settings the config declares to `PUT /projects/:ref/settings/config`. Keys the
 * config leaves out are not sent and not compared. A 409 `settings_differ` means Studio or the MCP changed a deployed
 * value since the last config push, so the push stops unless `--force-over-deployed`.
 */
import { isJsonObject } from "@supatype/shared"
import { errorMessage } from "./error-message.js"
import { settingsFromConfig } from "./environment-settings.js"
import type { SupatypeProjectConfig } from "./project-config.js"
import type { DeployTarget } from "./resolve-target.js"
import { TargetApiError, targetFetch } from "./target-client.js"
import { targetRequest } from "./target-request.js"
import { error, info } from "./ui/messages.js"
import { withSpinner } from "./ui/progress.js"

export interface SettingsPushOptions {
  /** `--force-over-deployed`: overwrite deployed overrides and re-lock them to the config. */
  forceOverDeployed?: boolean
}

function entryKey(entry: unknown): string | undefined {
  if (typeof entry === "string") return entry
  if (!isJsonObject(entry)) return undefined
  const path = entry["path"]
  if (typeof path === "string") return path
  const section = entry["section"]
  const key = entry["key"]
  if (typeof section === "string" && typeof key === "string") return `${section}.${key}`
  return typeof key === "string" ? key : undefined
}

function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((entry) => entryKey(entry) ?? [])
  if (!isJsonObject(value)) return []
  return Object.entries(value).flatMap(([section, entries]) => {
    if (Array.isArray(entries)) return entries.flatMap((entry) => {
      const key = typeof entry === "string" ? entry : undefined
      return key === undefined ? [] : [`${section}.${key}`]
    })
    return entries === true ? [section] : []
  })
}

function conflictKeys(details: Readonly<Record<string, unknown>> | undefined): string[] {
  if (details === undefined) return []
  for (const name of ["keys", "differing", "changed", "differences", "conflicts", "settings"]) {
    const keys = keysOf(details[name])
    if (keys.length > 0) return keys
  }
  return []
}

function reportSettingsDiffer(target: DeployTarget, err: TargetApiError): void {
  const keys = conflictKeys(err.details)
  const list = keys.length > 0 ? `\n${keys.map((key) => `  ${key}`).join("\n")}` : `\n  ${err.message}`
  error(
    `The settings deployed to ${target.environment} differ from supatype.config.ts: Studio or the MCP changed them since the last push.${list}\n` +
      "Nothing was applied. Run `supatype pull --deployed` to bring them into supatype.config.ts, or push anyway with --force-over-deployed.",
  )
  process.exitCode = 1
}

function isSettingsDiffer(err: unknown): err is TargetApiError {
  return err instanceof TargetApiError && err.status === 409
}

/**
 * The body `PUT /projects/:ref/settings/config` takes: only the settings the config declares.
 *
 * `admin.richText` is left out. It is not an environment setting on Cloud, which refuses the whole
 * body over a section it does not have, and that stopped the push. It reaches Studio with the
 * schema instead (`withStudioSettings`).
 */
export function settingsConfigBody(config: SupatypeProjectConfig): Record<string, unknown> | undefined {
  const { richText: _sentWithTheSchema, ...settings } = settingsFromConfig(config)
  if (Object.keys(settings).length === 0) return undefined
  return { ...settings }
}

/**
 * Send the config's settings to a Cloud target before the schema is applied. True when the push
 * must stop (refused over deployed changes, or the settings could not be sent); false when it
 * succeeded or there was nothing to send. A Cloud without the route is skipped as before.
 */
export async function pushSettingsConfig(
  config: SupatypeProjectConfig,
  target: DeployTarget,
  opts: SettingsPushOptions = {},
): Promise<boolean> {
  if (target.mode !== "cloud") return false
  const body = settingsConfigBody(config)
  if (body === undefined) return false
  if (opts.forceOverDeployed === true) body["force"] = true
  const request = targetRequest(target, { method: "PUT", subpath: "/settings/config", body })
  try {
    await withSpinner("Sending environment settings", () => targetFetch(target.apiBaseUrl, target.apiPrefix, request))
    info("Environment settings applied.")
    return false
  } catch (err) {
    if (err instanceof TargetApiError && err.status === 404) return false
    if (isSettingsDiffer(err)) {
      reportSettingsDiffer(target, err)
      return true
    }
    error(`The environment settings were not applied: ${errorMessage(err)}`)
    process.exitCode = 1
    return true
  }
}

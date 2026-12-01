/**
 * `mcp.app` in `supatype.config.ts`: the project switch for the app MCP, the server an app's own
 * signed-in users connect their agents to (`/mcp/v1`). Off unless `enabled` is true. Which models it
 * exposes is the schema's say, in each model's `mcp` block (`ModelMeta.mcp`).
 */
import { isJsonObject, type ManifestMcpLimits } from "@supatype/shared"
import { validateHttpUrl } from "./auth-providers.js"
import { objectAt } from "./ast-read.js"
import { manifestLimitsOf, validateMcpAppLimits, type McpAppLimitsConfig } from "./mcp-app-limits.js"
import type { SupatypeProjectConfig } from "./project-config.js"

/** `mcp.app` in the project config. */
export interface McpAppConfig {
  /** The app MCP answers only when this is true. Absent or false leaves it off. */
  enabled?: boolean
  /** What clients and the approval page call this server. */
  name?: string
  /** Sent as the server's instructions on `initialize`. */
  instructions?: string
  /** The app's own approval page. Absent means Supatype's default page. */
  consentUrl?: string
  /** `false` refuses dynamic client registration, so only clients registered by hand can connect. Default true. */
  dynamicRegistration?: boolean
  /** Caps this project asks for, each held to the platform's ceiling. Absent keys use the platform default. */
  limits?: McpAppLimitsConfig
}

/** `mcp` in the project config. */
export interface McpConfig {
  app?: McpAppConfig
}

/** What the manifest is written from: the switch on, and what `mcp.app` says of it. */
export interface McpAppSettings {
  enabled: true
  name?: string
  instructions?: string
  consentUrl?: string
  dynamicRegistration: boolean
  limits?: ManifestMcpLimits
}

const SECTIONS = ["app"] as const
const SETTINGS = ["enabled", "name", "instructions", "consentUrl", "dynamicRegistration", "limits"] as const

function requireText(value: unknown, path: string, filename: string): void {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${filename}: ${path} must be a non-empty string`)
}

function requireBoolean(value: unknown, path: string, filename: string): void {
  if (typeof value !== "boolean") throw new Error(`${filename}: ${path} must be true or false, got ${JSON.stringify(value)}`)
}

function validateApp(app: Record<string, unknown>, filename: string): void {
  for (const key of Object.keys(app)) {
    if (!(SETTINGS as readonly string[]).includes(key)) {
      throw new Error(`${filename}: mcp.app.${key} is not a setting (${SETTINGS.join(", ")})`)
    }
  }
  if (app["enabled"] !== undefined) requireBoolean(app["enabled"], "mcp.app.enabled", filename)
  if (app["name"] !== undefined) requireText(app["name"], "mcp.app.name", filename)
  if (app["instructions"] !== undefined) requireText(app["instructions"], "mcp.app.instructions", filename)
  if (app["dynamicRegistration"] !== undefined) requireBoolean(app["dynamicRegistration"], "mcp.app.dynamicRegistration", filename)
  validateMcpAppLimits(app["limits"], filename)
  const consentUrl = app["consentUrl"]
  if (consentUrl === undefined) return
  requireText(consentUrl, "mcp.app.consentUrl", filename)
  if (typeof consentUrl === "string") validateHttpUrl(consentUrl, "mcp.app.consentUrl", filename)
}

/** The checks for `mcp.app`, refused when the config is read. */
export function validateMcpApp(cfg: Readonly<Record<string, unknown>>, filename: string): void {
  const mcp = cfg["mcp"]
  if (mcp === undefined) return
  if (!isJsonObject(mcp)) throw new Error(`${filename}: mcp must be an object, as in { app: { enabled: true } }`)
  for (const key of Object.keys(mcp)) {
    if (!(SECTIONS as readonly string[]).includes(key)) {
      throw new Error(`${filename}: mcp.${key} is not an mcp section (${SECTIONS.join(", ")})`)
    }
  }
  const app = objectAt(cfg, "mcp", "app")
  if (mcp["app"] !== undefined && app === undefined) throw new Error(`${filename}: mcp.app must be an object, as in { enabled: true }`)
  if (app !== undefined) validateApp(app, filename)
}

/** The app MCP's settings when the config turns it on, else undefined: absent means off. */
export function mcpAppSettings(cfg: SupatypeProjectConfig): McpAppSettings | undefined {
  const app = cfg.mcp?.app
  if (app?.enabled !== true) return undefined
  const limits = manifestLimitsOf(app.limits)
  return {
    enabled: true,
    ...(app.name !== undefined && { name: app.name }),
    ...(app.instructions !== undefined && { instructions: app.instructions }),
    ...(app.consentUrl !== undefined && { consentUrl: app.consentUrl }),
    dynamicRegistration: app.dynamicRegistration !== false,
    ...(limits !== undefined && { limits }),
  }
}

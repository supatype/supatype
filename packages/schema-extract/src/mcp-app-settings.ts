/**
 * `mcp.app` in `supatype.config.ts`, as far as the route manifest needs it: the settings the app MCP
 * is written from. Off unless `enabled` is true. Which models it exposes is the schema's say, in each
 * model's `mcp` block (`ModelMeta.mcp`). The checks run when the config is read, in the CLI.
 */
import type { ManifestMcpLimits } from "@supatype/shared"
import { manifestLimitsOf, type McpAppLimitsConfig } from "./mcp-app-limits.js"
import type { SiteRebuildConfigInput } from "./model-site.js"
import type { SchedulesConfig } from "./schedules-manifest.js"
import type { FunctionSettingsInput } from "./function-settings.js"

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

/** The slice of the project config the manifest reads: the schema it is in, `mcp`, `schedules` and `build.rebuild`. */
export interface ManifestConfigInput {
  schema?: { pg_schema?: string }
  mcp?: McpConfig
  schedules?: SchedulesConfig | undefined
  functions?: FunctionSettingsInput["functions"]
  build?: SiteRebuildConfigInput["build"]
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

/** The app MCP's settings when the config turns it on, else undefined: absent means off. */
export function mcpAppSettings(cfg: Pick<ManifestConfigInput, "mcp">): McpAppSettings | undefined {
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

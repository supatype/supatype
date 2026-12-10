/**
 * `mcp.app` in `supatype.config.ts`: the project switch for the app MCP, the server an app's own
 * signed-in users connect their agents to (`/mcp/v1`). The settings and their types are in
 * @supatype/schema-extract, which writes the manifest from them; the checks are here.
 */
import { isJsonObject } from "@supatype/shared"
import { validateHttpUrl } from "./auth-providers.js"
import { objectAt } from "@supatype/schema-extract/ast-read"
import { validateMcpAppLimits } from "@supatype/schema-extract/mcp-app-limits"

export {
  mcpAppSettings,
  type McpAppConfig,
  type McpAppSettings,
  type McpConfig,
} from "@supatype/schema-extract/mcp-app-settings"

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


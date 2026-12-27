/**
 * The per-environment settings that can also live in `supatype.config.ts`: the app MCP, publishing,
 * realtime, rich text and hosted site sections. Cloud stores and returns them under camelCase section keys; the config
 * file keeps its own shape and snake_case names, and this module maps between the two.
 */
import { isJsonObject } from "@supatype/shared"
import { imageHostList, isEmbedProvider } from "@supatype/types/lexical"
import { STUDIO_ROLES } from "./studio-roles.js"
import type { SupatypeProjectConfig } from "./project-config-types.js"
import type { McpAppConfig } from "./mcp-app-settings.js"
import type { McpAppLimitsConfig } from "./mcp-app-limits.js"

export const SETTINGS_SECTIONS = ["appMcp", "publishing", "realtime", "richText", "site"] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]

export const APP_MCP_KEYS = ["enabled", "name", "instructions", "consentUrl", "dynamicRegistration", "limits"] as const
export const PUBLISHING_KEYS = [
  "draftVisibility",
  "previewDefaultTtl",
  "previewMaxRecordTtl",
  "previewMaxProjectTtl",
  "previewAllowProjectScope",
] as const
export const REALTIME_KEYS = ["channels", "recheckSeconds"] as const
export const RICH_TEXT_KEYS = ["imageBucket", "embeds", "imageHosts"] as const
export const SITE_KEYS = ["frameAncestors"] as const
export const LIMIT_KEYS = ["perUserInFlight", "perUserPerMinute", "perProjectInFlight"] as const

export type AppMcpSettings = McpAppConfig
export type AppMcpLimits = McpAppLimitsConfig

export interface PublishingSettings {
  draftVisibility?: string[]
  previewDefaultTtl?: number
  previewMaxRecordTtl?: number
  previewMaxProjectTtl?: number
  previewAllowProjectScope?: boolean
}

export interface RealtimeSettings {
  channels?: "open" | "declared"
  recheckSeconds?: number
}

export interface RichTextSettings {
  imageBucket?: string
  embeds?: string[]
  imageHosts?: string[]
}

export interface SiteSettings {
  frameAncestors?: string[]
}

export interface EnvironmentSettings {
  appMcp?: AppMcpSettings
  publishing?: PublishingSettings
  realtime?: RealtimeSettings
  richText?: RichTextSettings
  site?: SiteSettings
}

export interface SettingsEdit {
  path: readonly string[]
  value: unknown
  label: string
  section: SettingsSection
  key: string
}

const MAX_RECHECK_SECONDS = 86_400
/** How many origins `site.frameAncestors` may list: they all travel in one response header. */
const MAX_FRAME_ANCESTORS = 50
/**
 * An origin as the frame-ancestors directive may carry it, the same rule Cloud, the server and Studio
 * apply. Stricter than parsing a URL: `https://a;b` parses, and would start another directive.
 */
const FRAME_ORIGIN = /^https?:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?$/
const CONFIG_LABELS: Record<SettingsSection, Record<string, string>> = {
  appMcp: {
    enabled: "mcp.app.enabled",
    name: "mcp.app.name",
    instructions: "mcp.app.instructions",
    consentUrl: "mcp.app.consentUrl",
    dynamicRegistration: "mcp.app.dynamicRegistration",
    limits: "mcp.app.limits",
  },
  publishing: {
    draftVisibility: "publishing.draft_visibility",
    previewDefaultTtl: "publishing.preview.default_ttl",
    previewMaxRecordTtl: "publishing.preview.max_record_ttl",
    previewMaxProjectTtl: "publishing.preview.max_project_ttl",
    previewAllowProjectScope: "publishing.preview.allow_project_scope",
  },
  realtime: { channels: "realtime.channels", recheckSeconds: "realtime.recheckSeconds" },
  richText: {
    imageBucket: "admin.richText.imageBucket",
    embeds: "admin.richText.embeds",
    imageHosts: "admin.richText.imageHosts",
  },
  site: { frameAncestors: "site.frameAncestors" },
}

function isWholeAtLeast(value: unknown, min: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== ""
}

function isConsentUrl(value: unknown): value is string {
  if (!isText(value)) return false
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

function isRoleList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((role) => typeof role === "string")
}

function limitProblem(value: unknown): string | undefined {
  if (!isJsonObject(value)) return "must be an object of whole numbers of at least 1"
  for (const key of Object.keys(value)) {
    if (!(LIMIT_KEYS as readonly string[]).includes(key)) {
      return `.${key} is not a limit (${LIMIT_KEYS.join(", ")})`
    }
  }
  for (const key of LIMIT_KEYS) {
    const limit = value[key]
    if (limit !== undefined && !isWholeAtLeast(limit, 1)) return `.${key} must be a whole number of at least 1`
  }
  return undefined
}

function appMcpProblem(key: string, value: unknown): string | undefined {
  switch (key) {
    case "enabled":
    case "dynamicRegistration":
      return typeof value === "boolean" ? undefined : "must be true or false"
    case "name":
    case "instructions":
      return isText(value) ? undefined : "must be a non-empty string"
    case "consentUrl":
      return isConsentUrl(value) ? undefined : "must be an absolute http(s) URL"
    case "limits":
      return limitProblem(value)
    default:
      return `is not a setting (${APP_MCP_KEYS.join(", ")})`
  }
}

function publishingProblem(key: string, value: unknown): string | undefined {
  switch (key) {
    case "draftVisibility":
      return isRoleList(value) ? undefined : "must be an array of Studio roles"
    case "previewAllowProjectScope":
      return typeof value === "boolean" ? undefined : "must be true or false"
    case "previewDefaultTtl":
    case "previewMaxRecordTtl":
    case "previewMaxProjectTtl":
      return isWholeAtLeast(value, 1) ? undefined : "must be a whole number of seconds of at least 1"
    default:
      return `is not a setting (${PUBLISHING_KEYS.join(", ")})`
  }
}

function realtimeProblem(key: string, value: unknown): string | undefined {
  if (key === "channels") return value === "open" || value === "declared" ? undefined : 'must be "open" or "declared"'
  if (key !== "recheckSeconds") return `is not a setting (${REALTIME_KEYS.join(", ")})`
  return isWholeAtLeast(value, 1) && value <= MAX_RECHECK_SECONDS
    ? undefined
    : `must be a whole number of seconds from 1 to ${MAX_RECHECK_SECONDS}`
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
}

function richTextProblem(key: string, value: unknown): string | undefined {
  switch (key) {
    case "imageBucket":
      return isText(value) ? undefined : "must be a non-empty string"
    case "embeds":
      return isStringList(value) && value.every(isEmbedProvider) ? undefined : "must be an array of embed providers"
    case "imageHosts":
      return isStringList(value) ? undefined : "must be an array of host names"
    default:
      return `is not a setting (${RICH_TEXT_KEYS.join(", ")})`
  }
}

/** The list as it is sent: trimmed, in lower case, without a trailing slash, each origin once. */
export function normalizeFrameAncestors(origins: readonly string[]): string[] {
  return [...new Set(origins.map((origin) => origin.trim().toLowerCase().replace(/\/$/, "")))]
}

function siteProblem(key: string, value: unknown): string | undefined {
  if (key !== "frameAncestors") return `is not a setting (${SITE_KEYS.join(", ")})`
  if (!isStringList(value)) return 'must be an array of origins (scheme://host[:port]) or "*"'
  const bad = value.find((origin) => origin !== "*" && !FRAME_ORIGIN.test(origin))
  if (bad !== undefined) return `must be an array of origins (scheme://host[:port]) or "*"; not ${JSON.stringify(bad)}`
  return value.length > MAX_FRAME_ANCESTORS ? `may list at most ${MAX_FRAME_ANCESTORS} origins` : undefined
}

/** The checks for `site` in the config, refused when the config is read. */
export function validateSiteConfig(cfg: Readonly<Record<string, unknown>>, filename: string): void {
  const site = cfg["site"]
  if (site === undefined) return
  if (!isJsonObject(site)) throw new Error(`${filename}: site must be an object, as in { frameAncestors: ["https://example.com"] }`)
  for (const [key, value] of Object.entries(site)) {
    if (value === undefined) continue
    assertSettingValue("site", key, isStringList(value) ? normalizeFrameAncestors(value) : value, filename)
  }
}

/** `site.frameAncestors` as it is sent and rendered, or undefined when the config does not set it. */
export function frameAncestorsOf(config: SupatypeProjectConfig): string[] | undefined {
  const origins = config.site?.frameAncestors
  if (origins === undefined) return undefined
  const list = normalizeFrameAncestors(origins)
  assertSettingValue("site", "frameAncestors", list, "supatype.config.ts")
  return list
}

/**
 * Rich text settings as Studio reads them: a bucket trimmed and left out when empty, `embeds` without
 * repeats or unknown providers (an empty list is kept, it means no provider is allowed), and
 * `imageHosts` in lower case without blanks or repeats, left out when empty. Undefined when nothing is left.
 */
export function normalizeRichText(input: {
  imageBucket?: string | undefined
  embeds?: readonly string[] | undefined
  imageHosts?: readonly unknown[] | undefined
}): RichTextSettings | undefined {
  const imageBucket = input.imageBucket?.trim()
  const embeds = input.embeds === undefined ? undefined : [...new Set(input.embeds.filter(isEmbedProvider))]
  const imageHosts = imageHostList(input.imageHosts ?? [])
  const settings: RichTextSettings = {
    ...(imageBucket !== undefined && imageBucket !== "" && { imageBucket }),
    ...(embeds !== undefined && { embeds }),
    ...(imageHosts.length > 0 && { imageHosts }),
  }
  return Object.keys(settings).length > 0 ? settings : undefined
}

/** Why `value` is not a valid value for `section.key`, or undefined when it is. */
export function settingValueProblem(section: SettingsSection, key: string, value: unknown): string | undefined {
  if (section === "appMcp") return appMcpProblem(key, value)
  if (section === "publishing") return publishingProblem(key, value)
  if (section === "richText") return richTextProblem(key, value)
  if (section === "site") return siteProblem(key, value)
  return realtimeProblem(key, value)
}

/** The config path a section's key is written to. */
export function configLabelOf(section: SettingsSection, key: string): string {
  return CONFIG_LABELS[section][key] ?? `${section}.${key}`
}

/** Refuse an invalid setting before it is written or sent. */
export function assertSettingValue(section: SettingsSection, key: string, value: unknown, prefix: string): void {
  const problem = settingValueProblem(section, key, value)
  if (problem !== undefined) throw new Error(`${prefix}: ${configLabelOf(section, key)} ${problem}`)
}

function limitsFromConfig(limits: McpAppLimitsConfig, filename: string): AppMcpLimits {
  assertSettingValue("appMcp", "limits", limits, filename)
  const out: AppMcpLimits = {}
  for (const key of LIMIT_KEYS) {
    const value = limits[key]
    if (value !== undefined) out[key] = value
  }
  return out
}

function appMcpFromConfig(app: McpAppConfig): AppMcpSettings {
  const out: AppMcpSettings = {}
  if (app.enabled !== undefined) {
    assertSettingValue("appMcp", "enabled", app.enabled, "supatype.config.ts")
    out.enabled = app.enabled
  }
  fillAppMcpText(app, out)
  if (app.dynamicRegistration !== undefined) {
    assertSettingValue("appMcp", "dynamicRegistration", app.dynamicRegistration, "supatype.config.ts")
    out.dynamicRegistration = app.dynamicRegistration
  }
  if (app.limits !== undefined) out.limits = limitsFromConfig(app.limits, "supatype.config.ts")
  return out
}

function fillAppMcpText(app: McpAppConfig, out: AppMcpSettings): void {
  if (app.name !== undefined) {
    assertSettingValue("appMcp", "name", app.name, "supatype.config.ts")
    out.name = app.name
  }
  if (app.instructions !== undefined) {
    assertSettingValue("appMcp", "instructions", app.instructions, "supatype.config.ts")
    out.instructions = app.instructions
  }
  if (app.consentUrl !== undefined) {
    assertSettingValue("appMcp", "consentUrl", app.consentUrl, "supatype.config.ts")
    out.consentUrl = app.consentUrl
  }
}

function selectedDraftRoles(roles: readonly string[]): string[] {
  const known = new Set<string>(STUDIO_ROLES)
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of roles) {
    const role = raw.trim().toLowerCase()
    if (!known.has(role) || seen.has(role)) continue
    seen.add(role)
    out.push(role)
  }
  return out
}

const PUBLISHING_CONFIG_KEYS = ["draft_visibility", "preview"] as const
const PREVIEW_CONFIG_KEYS = ["default_ttl", "max_record_ttl", "max_project_ttl", "allow_project_scope"] as const

function previewConfigProblem(preview: Record<string, unknown>, filename: string): void {
  for (const key of Object.keys(preview)) {
    if (!(PREVIEW_CONFIG_KEYS as readonly string[]).includes(key)) {
      throw new Error(`${filename}: publishing.preview.${key} is not a setting (${PREVIEW_CONFIG_KEYS.join(", ")})`)
    }
  }
  for (const key of ["default_ttl", "max_record_ttl", "max_project_ttl"] as const) {
    const value = preview[key]
    if (value === undefined) continue
    if (!isWholeAtLeast(value, 1)) {
      throw new Error(`${filename}: publishing.preview.${key} must be a whole number of seconds of at least 1, got ${JSON.stringify(value)}`)
    }
  }
  const scope = preview["allow_project_scope"]
  if (scope !== undefined && typeof scope !== "boolean") {
    throw new Error(`${filename}: publishing.preview.allow_project_scope must be true or false, got ${JSON.stringify(scope)}`)
  }
}

/** The checks for `publishing` in the config, refused when the config is read. */
export function validatePublishingConfig(cfg: Readonly<Record<string, unknown>>, filename: string): void {
  const publishing = cfg["publishing"]
  if (publishing === undefined) return
  if (!isJsonObject(publishing)) throw new Error(`${filename}: publishing must be an object, as in { draft_visibility: ["admin"] }`)
  for (const key of Object.keys(publishing)) {
    if (!(PUBLISHING_CONFIG_KEYS as readonly string[]).includes(key)) {
      throw new Error(`${filename}: publishing.${key} is not a setting (${PUBLISHING_CONFIG_KEYS.join(", ")})`)
    }
  }
  const draft = publishing["draft_visibility"]
  if (draft !== undefined && !isRoleList(draft)) {
    throw new Error(`${filename}: publishing.draft_visibility must be an array of Studio roles`)
  }
  const preview = publishing["preview"]
  if (preview !== undefined && !isJsonObject(preview)) {
    throw new Error(`${filename}: publishing.preview must be an object`)
  }
  if (preview !== undefined) previewConfigProblem(preview, filename)
}

function publishingFromConfig(publishing: NonNullable<SupatypeProjectConfig["publishing"]>): PublishingSettings {
  const out: PublishingSettings = {}
  if (publishing.draft_visibility !== undefined) {
    assertSettingValue("publishing", "draftVisibility", publishing.draft_visibility, "supatype.config.ts")
    out.draftVisibility = selectedDraftRoles(publishing.draft_visibility)
  }
  const preview = publishing.preview
  if (preview === undefined) return out
  fillPreviewFromConfig(preview, out)
  return out
}

function fillPreviewFromConfig(
  preview: NonNullable<NonNullable<SupatypeProjectConfig["publishing"]>["preview"]>,
  out: PublishingSettings,
): void {
  if (preview.default_ttl !== undefined) {
    assertSettingValue("publishing", "previewDefaultTtl", preview.default_ttl, "supatype.config.ts")
    out.previewDefaultTtl = preview.default_ttl
  }
  if (preview.max_record_ttl !== undefined) {
    assertSettingValue("publishing", "previewMaxRecordTtl", preview.max_record_ttl, "supatype.config.ts")
    out.previewMaxRecordTtl = preview.max_record_ttl
  }
  if (preview.max_project_ttl !== undefined) {
    assertSettingValue("publishing", "previewMaxProjectTtl", preview.max_project_ttl, "supatype.config.ts")
    out.previewMaxProjectTtl = preview.max_project_ttl
  }
  if (preview.allow_project_scope !== undefined) {
    assertSettingValue("publishing", "previewAllowProjectScope", preview.allow_project_scope, "supatype.config.ts")
    out.previewAllowProjectScope = preview.allow_project_scope
  }
}

function realtimeFromConfig(realtime: NonNullable<SupatypeProjectConfig["realtime"]>): RealtimeSettings {
  const out: RealtimeSettings = {}
  if (realtime.channels !== undefined) {
    assertSettingValue("realtime", "channels", realtime.channels, "supatype.config.ts")
    out.channels = realtime.channels
  }
  if (realtime.recheckSeconds !== undefined) {
    assertSettingValue("realtime", "recheckSeconds", realtime.recheckSeconds, "supatype.config.ts")
    out.recheckSeconds = realtime.recheckSeconds
  }
  return out
}

function richTextFromConfig(richText: NonNullable<NonNullable<SupatypeProjectConfig["admin"]>["richText"]>): RichTextSettings {
  return normalizeRichText(richText) ?? {}
}

/** The settings the config file declares, in their Cloud shape. Keys it leaves out stay absent. */
export function settingsFromConfig(config: SupatypeProjectConfig): EnvironmentSettings {
  const appMcp = config.mcp?.app === undefined ? undefined : appMcpFromConfig(config.mcp.app)
  const publishing = config.publishing === undefined ? undefined : publishingFromConfig(config.publishing)
  const realtime = config.realtime === undefined ? undefined : realtimeFromConfig(config.realtime)
  const richText = config.admin?.richText === undefined ? undefined : richTextFromConfig(config.admin.richText)
  const frameAncestors = frameAncestorsOf(config)
  return {
    ...(appMcp !== undefined && Object.keys(appMcp).length > 0 && { appMcp }),
    ...(publishing !== undefined && Object.keys(publishing).length > 0 && { publishing }),
    ...(realtime !== undefined && Object.keys(realtime).length > 0 && { realtime }),
    ...(richText !== undefined && Object.keys(richText).length > 0 && { richText }),
    // An empty list is sent: it says nobody else may frame the site, and locks the key to the file.
    ...(frameAncestors !== undefined && { site: { frameAncestors } }),
  }
}

function normalizedValue(value: unknown): unknown {
  if (!isJsonObject(value) || !("value" in value)) return value
  return value["value"]
}

function limitsValue(value: unknown, prefix: string): AppMcpLimits {
  assertSettingValue("appMcp", "limits", value, prefix)
  if (!isJsonObject(value)) return {}
  const out: AppMcpLimits = {}
  for (const key of LIMIT_KEYS) {
    const limit = value[key]
    if (isWholeAtLeast(limit, 1)) out[key] = limit
  }
  return out
}

function appMcpValue(key: string, raw: unknown, prefix: string): unknown {
  const value = normalizedValue(raw)
  assertSettingValue("appMcp", key, value, prefix)
  return key === "limits" ? limitsValue(value, prefix) : value
}

function publishingValue(key: string, raw: unknown, prefix: string): unknown {
  const value = normalizedValue(raw)
  if (key === "draftVisibility" && isRoleList(value)) {
    const unknownRole = value.find((role) => !(STUDIO_ROLES as readonly string[]).includes(role))
    if (unknownRole !== undefined) throw new Error(`${prefix}: publishing.draft_visibility has unknown role "${unknownRole}"`)
  }
  assertSettingValue("publishing", key, value, prefix)
  return value
}

function realtimeValue(key: string, raw: unknown, prefix: string): unknown {
  const value = normalizedValue(raw)
  assertSettingValue("realtime", key, value, prefix)
  return value
}

function richTextValue(key: string, raw: unknown, prefix: string): unknown {
  const value = normalizedValue(raw)
  assertSettingValue("richText", key, value, prefix)
  return value
}

function siteValue(key: string, raw: unknown, prefix: string): unknown {
  const value = normalizedValue(raw)
  assertSettingValue("site", key, value, prefix)
  return value
}

function sectionFromRaw(section: SettingsSection, raw: unknown, prefix: string): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null) return undefined
  if (!isJsonObject(raw)) throw new Error(`${prefix}: ${section} must be an object`)
  const out: Record<string, unknown> = {}
  for (const [key, rawValue] of Object.entries(raw)) {
    if (rawValue === undefined || rawValue === null) continue
    const value =
      section === "appMcp"
        ? appMcpValue(key, rawValue, prefix)
        : section === "publishing"
          ? publishingValue(key, rawValue, prefix)
          : section === "richText"
            ? richTextValue(key, rawValue, prefix)
            : section === "site"
              ? siteValue(key, rawValue, prefix)
              : realtimeValue(key, rawValue, prefix)
    out[key] = value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** The settings in `GET /projects/:ref/settings/deployed`, checked before any is written. */
export function parseDeployedSettings(answer: unknown, prefix: string): EnvironmentSettings {
  if (!isJsonObject(answer)) throw new Error(`${prefix}: expected a settings object`)
  const container = isJsonObject(answer["settings"]) ? answer["settings"] : answer
  const appMcp = sectionFromRaw("appMcp", container["appMcp"], prefix)
  const publishing = sectionFromRaw("publishing", container["publishing"], prefix)
  const realtime = sectionFromRaw("realtime", container["realtime"], prefix)
  const richText = sectionFromRaw("richText", container["richText"], prefix)
  const site = sectionFromRaw("site", container["site"], prefix)
  return {
    ...(appMcp !== undefined && { appMcp }),
    ...(publishing !== undefined && { publishing }),
    ...(realtime !== undefined && { realtime }),
    ...(richText !== undefined && { richText }),
    ...(site !== undefined && { site }),
  }
}

function appMcpEdits(settings: AppMcpSettings): SettingsEdit[] {
  const edits: SettingsEdit[] = []
  const add = (key: string, value: unknown, path: readonly string[]) => {
    edits.push({ path, value, label: configLabelOf("appMcp", key), section: "appMcp", key })
  }
  if (settings.enabled !== undefined) add("enabled", settings.enabled, ["mcp", "app", "enabled"])
  if (settings.name !== undefined) add("name", settings.name, ["mcp", "app", "name"])
  if (settings.instructions !== undefined) add("instructions", settings.instructions, ["mcp", "app", "instructions"])
  if (settings.consentUrl !== undefined) add("consentUrl", settings.consentUrl, ["mcp", "app", "consentUrl"])
  if (settings.dynamicRegistration !== undefined) add("dynamicRegistration", settings.dynamicRegistration, ["mcp", "app", "dynamicRegistration"])
  const limits = settings.limits
  if (limits !== undefined) {
    const keys = LIMIT_KEYS.filter((key) => limits[key] !== undefined)
    for (const key of keys) add("limits", limits[key], ["mcp", "app", "limits", key])
    if (keys.length === 0) add("limits", {}, ["mcp", "app", "limits"])
  }
  return edits
}

function publishingEdits(settings: PublishingSettings): SettingsEdit[] {
  const edits: SettingsEdit[] = []
  const add = (key: string, value: unknown, path: readonly string[]) => {
    edits.push({ path, value, label: configLabelOf("publishing", key), section: "publishing", key })
  }
  if (settings.draftVisibility !== undefined) add("draftVisibility", settings.draftVisibility, ["publishing", "draft_visibility"])
  if (settings.previewDefaultTtl !== undefined) add("previewDefaultTtl", settings.previewDefaultTtl, ["publishing", "preview", "default_ttl"])
  if (settings.previewMaxRecordTtl !== undefined) add("previewMaxRecordTtl", settings.previewMaxRecordTtl, ["publishing", "preview", "max_record_ttl"])
  if (settings.previewMaxProjectTtl !== undefined) add("previewMaxProjectTtl", settings.previewMaxProjectTtl, ["publishing", "preview", "max_project_ttl"])
  if (settings.previewAllowProjectScope !== undefined) add("previewAllowProjectScope", settings.previewAllowProjectScope, ["publishing", "preview", "allow_project_scope"])
  return edits
}

function realtimeEdits(settings: RealtimeSettings): SettingsEdit[] {
  const edits: SettingsEdit[] = []
  const add = (key: string, value: unknown, path: readonly string[]) => {
    edits.push({ path, value, label: configLabelOf("realtime", key), section: "realtime", key })
  }
  if (settings.channels !== undefined) add("channels", settings.channels, ["realtime", "channels"])
  if (settings.recheckSeconds !== undefined) add("recheckSeconds", settings.recheckSeconds, ["realtime", "recheckSeconds"])
  return edits
}

function richTextEdits(settings: RichTextSettings): SettingsEdit[] {
  const edits: SettingsEdit[] = []
  for (const key of RICH_TEXT_KEYS) {
    const value = settings[key]
    if (value === undefined) continue
    edits.push({ path: ["admin", "richText", key], value, label: configLabelOf("richText", key), section: "richText", key })
  }
  return edits
}

function siteEdits(settings: SiteSettings): SettingsEdit[] {
  if (settings.frameAncestors === undefined) return []
  const label = configLabelOf("site", "frameAncestors")
  return [{ path: ["site", "frameAncestors"], value: settings.frameAncestors, label, section: "site", key: "frameAncestors" }]
}

/** Every config edit the deployed settings make, in file section order. */
export function settingsConfigEdits(settings: EnvironmentSettings): SettingsEdit[] {
  return [
    ...(settings.appMcp === undefined ? [] : appMcpEdits(settings.appMcp)),
    ...(settings.publishing === undefined ? [] : publishingEdits(settings.publishing)),
    ...(settings.realtime === undefined ? [] : realtimeEdits(settings.realtime)),
    ...(settings.richText === undefined ? [] : richTextEdits(settings.richText)),
    ...(settings.site === undefined ? [] : siteEdits(settings.site)),
  ]
}

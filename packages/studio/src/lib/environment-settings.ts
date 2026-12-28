import type { BadgeVariant } from "../components/ui.js"
import { sameJson } from "./json.js"

/**
 * Per-environment project settings that may come from `supatype.config.ts`, Studio or the MCP.
 *
 * The config file is the source of truth for a key it sets. A key it sets is read-only here until
 * the project owner unlocks that one key, and an unlocked override wins until the next config push.
 * The shapes match the Phase 7b settings contract.
 */

export const SETTING_SECTIONS = ["appMcp", "publishing", "realtime", "site"] as const
export type SettingsSection = (typeof SETTING_SECTIONS)[number]

export const SETTING_SOURCES = ["config", "studio", "mcp", "default"] as const
export type SettingSource = (typeof SETTING_SOURCES)[number]

/** The words the source Badge shows for each owner of a setting. */
export const SETTING_SOURCE_LABEL: Record<SettingSource, string> = {
  config: "Config file",
  studio: "Studio",
  mcp: "MCP",
  default: "Default",
}

/** The Badge colour for each source. */
export const SETTING_SOURCE_VARIANT: Record<SettingSource, BadgeVariant> = {
  config: "blue",
  studio: "green",
  mcp: "indigo",
  default: "outline",
}

export const REALTIME_CHANNEL_MODES = ["open", "declared"] as const
export type RealtimeChannelMode = (typeof REALTIME_CHANNEL_MODES)[number]

export const STUDIO_ROLE_OPTIONS = ["admin", "developer", "editor", "viewer"] as const
export type DraftVisibilityRole = (typeof STUDIO_ROLE_OPTIONS)[number]

export const DEFAULT_DRAFT_VISIBILITY: readonly DraftVisibilityRole[] = ["admin", "developer", "editor"]
export const MAX_RECHECK_SECONDS = 86_400
/** How many origins `site.frameAncestors` may hold: they all travel in one response header. */
export const MAX_FRAME_ANCESTORS = 50

/** `mcp.app.limits`: each an optional whole number of at least 1. */
export interface AppMcpLimits {
  perUserInFlight?: number
  perUserPerMinute?: number
  perProjectInFlight?: number
}

export interface AppMcpSettings {
  enabled: boolean
  name: string | null
  instructions: string | null
  consentUrl: string | null
  dynamicRegistration: boolean
  limits: AppMcpLimits
}

export interface PublishingSettings {
  draftVisibility: string[]
  previewDefaultTtl: number
  previewMaxRecordTtl: number
  previewMaxProjectTtl: number
  previewAllowProjectScope: boolean
}

export interface RealtimeSettings {
  channels: RealtimeChannelMode
  recheckSeconds: number
}

export interface SiteSettings {
  /** Origins whose pages may show the hosted site in a frame, besides the site itself and Studio. */
  frameAncestors: string[]
}

export type SettingValue = boolean | string | string[] | number | AppMcpLimits | null

/** One setting's effective value, where it comes from, and whether Studio may change it. */
export interface SettingEntry<T = SettingValue> {
  value: T
  source: SettingSource
  /** True while the config file owns the key and no owner unlock exists. */
  locked: boolean
  /** True when the project owner has unlocked a config-owned key. */
  unlocked: boolean
  /** The config file's value when it sets one, shown beside an unlocked override. */
  configValue: T | null
  /** The account that last changed the override, when the host reports it. */
  updatedBy?: string | null
  /** When the override was last changed, ISO 8601, when the host reports it. */
  updatedAt?: string | null
}

/** The parts of an entry a row needs to show its source and read-only state. */
export type SettingEntrySummary = Pick<SettingEntry, "source" | "locked" | "unlocked" | "configValue">

export type AppMcpSection = { [K in keyof AppMcpSettings]: SettingEntry<AppMcpSettings[K]> }
export type PublishingSection = { [K in keyof PublishingSettings]: SettingEntry<PublishingSettings[K]> }
export type RealtimeSection = { [K in keyof RealtimeSettings]: SettingEntry<RealtimeSettings[K]> }

export type SiteSection = { [K in keyof SiteSettings]: SettingEntry<SiteSettings[K]> }

export interface EnvironmentSettingsSnapshot {
  environment: string
  appMcp: AppMcpSection
  publishing: PublishingSection
  realtime: RealtimeSection
  /** Absent from a host that does not have the hosted site settings yet; the form then leaves the card out. */
  site?: SiteSection
}

/**
 * What the settings forms read and save, wherever the routes live. Self-host Studio and Cloud Studio
 * each hand the form an implementation of this interface; the form never fetches on its own.
 */
export interface EnvironmentSettingsApi {
  /** Every setting for the environment, with its per-key source and lock state. */
  list(): Promise<EnvironmentSettingsSnapshot>
  /** One setting, read again from the server. */
  get(section: SettingsSection, key: string): Promise<SettingEntry>
  /** Save one key's override; the refreshed snapshot comes back. */
  update(section: SettingsSection, key: string, value: SettingValue): Promise<EnvironmentSettingsSnapshot>
  /** Owner unlock of one config-owned key; the refreshed snapshot comes back. */
  unlock(section: SettingsSection, key: string): Promise<EnvironmentSettingsSnapshot>
}

/** One key to save, as a section form produces it from its draft. */
export interface SettingChange {
  section: SettingsSection
  key: string
  value: SettingValue
}

export interface DraftCheck {
  changes: SettingChange[]
  errors: Record<string, string>
  dirty: boolean
}

export interface LimitsDraft {
  perUserInFlight: string
  perUserPerMinute: string
  perProjectInFlight: string
}

export interface AppMcpDraft {
  enabled: boolean
  name: string
  instructions: string
  consentUrl: string
  dynamicRegistration: boolean
  limits: LimitsDraft
}

export interface PublishingDraft {
  draftVisibility: string[]
  previewDefaultTtl: string
  previewMaxRecordTtl: string
  previewMaxProjectTtl: string
  previewAllowProjectScope: boolean
}

export interface RealtimeDraft {
  channels: RealtimeChannelMode
  recheckSeconds: string
}

export interface SiteDraft {
  /** One origin per line, as typed. */
  frameAncestors: string
}

type FieldParse<T> =
  | { dirty: boolean; ok: true; value: T }
  | { dirty: boolean; ok: false; error: string }

/** The draft a form starts from for `section`. */
export function appMcpDraft(section: AppMcpSection): AppMcpDraft {
  return {
    enabled: section.enabled.value,
    name: section.name.value ?? "",
    instructions: section.instructions.value ?? "",
    consentUrl: section.consentUrl.value ?? "",
    dynamicRegistration: section.dynamicRegistration.value,
    limits: limitsDraft(section.limits.value),
  }
}

function limitsDraft(limits: AppMcpLimits): LimitsDraft {
  return {
    perUserInFlight: limits.perUserInFlight === undefined ? "" : String(limits.perUserInFlight),
    perUserPerMinute: limits.perUserPerMinute === undefined ? "" : String(limits.perUserPerMinute),
    perProjectInFlight: limits.perProjectInFlight === undefined ? "" : String(limits.perProjectInFlight),
  }
}

export function publishingDraft(section: PublishingSection): PublishingDraft {
  return {
    draftVisibility: STUDIO_ROLE_OPTIONS.filter((role) => section.draftVisibility.value.includes(role)),
    previewDefaultTtl: String(section.previewDefaultTtl.value),
    previewMaxRecordTtl: String(section.previewMaxRecordTtl.value),
    previewMaxProjectTtl: String(section.previewMaxProjectTtl.value),
    previewAllowProjectScope: section.previewAllowProjectScope.value,
  }
}

export function realtimeDraft(section: RealtimeSection): RealtimeDraft {
  return { channels: section.channels.value, recheckSeconds: String(section.recheckSeconds.value) }
}

export function siteDraft(section: SiteSection): SiteDraft {
  return { frameAncestors: section.frameAncestors.value.join("\n") }
}

/**
 * A readable form of a setting value, for the config-file note beside an unlocked override. An empty list
 * means something different for each setting, so the row says what (`emptyList`).
 */
export function formatSettingValue(value: SettingValue, emptyList = "No roles (creators only)"): string {
  if (value === null) return "not set"
  if (typeof value === "boolean") return value ? "On" : "Off"
  if (Array.isArray(value)) return value.length === 0 ? emptyList : value.join(", ")
  if (typeof value === "object") return JSON.stringify(value)
  return String(value)
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

function emptyCheck(): DraftCheck {
  return { changes: [], errors: {}, dirty: false }
}

function finishCheck(out: DraftCheck): DraftCheck {
  out.dirty = out.changes.length > 0 || Object.keys(out.errors).length > 0
  return out
}

function applyField<T extends SettingValue>(
  out: DraftCheck,
  section: SettingsSection,
  key: string,
  parsed: FieldParse<T>,
  current: T,
): void {
  if (!parsed.ok) {
    out.errors[key] = parsed.error
    return
  }
  if (!parsed.dirty) return
  if (sameJson(parsed.value, current)) return
  out.changes.push({ section, key, value: parsed.value })
}

function flagField(value: boolean, current: boolean): FieldParse<boolean> {
  return { dirty: value !== current, ok: true, value }
}

function parseTextField(raw: string, current: string | null, label: string, url = false): FieldParse<string | null> {
  const trimmed = raw.trim()
  if (trimmed === "") return { dirty: current !== null, ok: true, value: null }
  if (url && !isHttpUrl(trimmed)) return { dirty: true, ok: false, error: `${label} must be an absolute http(s) address.` }
  return { dirty: trimmed !== current, ok: true, value: trimmed }
}

function parseNumberField(
  raw: string,
  current: number,
  label: string,
  min: number,
  max?: number,
): FieldParse<number> {
  const trimmed = raw.trim()
  const dirty = trimmed !== String(current)
  if (trimmed === "") return { dirty, ok: false, error: `${label} is required.` }
  if (!/^-?\d+$/.test(trimmed)) return { dirty, ok: false, error: `${label} must be a whole number.` }
  const value = Number(trimmed)
  const inRange = Number.isSafeInteger(value) && value >= min && (max === undefined || value <= max)
  if (!inRange) {
    const bounds = max === undefined ? `at least ${min}` : `from ${min} to ${max}`
    return { dirty, ok: false, error: `${label} must be a whole number ${bounds}.` }
  }
  return { dirty, ok: true, value }
}

function parseLimitField(raw: string, current: number | undefined, label: string): FieldParse<number | null> {
  const trimmed = raw.trim()
  const expected = current === undefined ? "" : String(current)
  if (trimmed === "") return { dirty: expected !== "", ok: true, value: null }
  if (!/^\d+$/.test(trimmed)) {
    return { dirty: trimmed !== expected, ok: false, error: `${label} must be a whole number of at least 1.` }
  }
  const value = Number(trimmed)
  if (!Number.isSafeInteger(value) || value < 1) {
    return { dirty: true, ok: false, error: `${label} must be a whole number of at least 1.` }
  }
  return { dirty: trimmed !== expected, ok: true, value }
}

function sameRoleList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((role) => b.includes(role))
}

function parseRolesField(roles: readonly string[], current: readonly string[]): FieldParse<string[]> {
  const unknown = roles.find((role) => !(STUDIO_ROLE_OPTIONS as readonly string[]).includes(role))
  if (unknown !== undefined) return { dirty: true, ok: false, error: `Unknown Studio role "${unknown}".` }
  const canonical = STUDIO_ROLE_OPTIONS.filter((role) => roles.includes(role))
  return { dirty: !sameRoleList(canonical, current), ok: true, value: canonical }
}

function appMcpLimitsChange(section: AppMcpSection, draft: LimitsDraft, out: DraftCheck): void {
  const fields = [
    ["perUserInFlight", "Per-user in flight"],
    ["perUserPerMinute", "Per-user per minute"],
    ["perProjectInFlight", "Per-project in flight"],
  ] as const
  const next: AppMcpLimits = {}
  let dirty = false
  for (const [key, label] of fields) {
    const parsed = parseLimitField(draft[key], section.limits.value[key], label)
    if (parsed.dirty) dirty = true
    if (!parsed.ok) {
      out.errors[`limits.${key}`] = parsed.error
      continue
    }
    if (parsed.value !== null) next[key] = parsed.value
  }
  const failed = Object.keys(out.errors).some((key) => key.startsWith("limits."))
  if (dirty && !failed && !sameJson(next, section.limits.value)) {
    out.changes.push({ section: "appMcp", key: "limits", value: next })
  }
}

/** The draft's changes and field errors for the app MCP section. */
export function appMcpChanges(section: AppMcpSection, draft: AppMcpDraft): DraftCheck {
  const out = emptyCheck()
  applyField(out, "appMcp", "enabled", flagField(draft.enabled, section.enabled.value), section.enabled.value)
  applyField(out, "appMcp", "name", parseTextField(draft.name, section.name.value, "Name"), section.name.value)
  applyField(
    out,
    "appMcp",
    "instructions",
    parseTextField(draft.instructions, section.instructions.value, "Instructions"),
    section.instructions.value,
  )
  applyField(
    out,
    "appMcp",
    "consentUrl",
    parseTextField(draft.consentUrl, section.consentUrl.value, "Approval page URL", true),
    section.consentUrl.value,
  )
  const dynamic = flagField(draft.dynamicRegistration, section.dynamicRegistration.value)
  applyField(out, "appMcp", "dynamicRegistration", dynamic, section.dynamicRegistration.value)
  appMcpLimitsChange(section, draft.limits, out)
  return finishCheck(out)
}

/** The draft's changes and field errors for the publishing section. */
export function publishingChanges(section: PublishingSection, draft: PublishingDraft): DraftCheck {
  const out = emptyCheck()
  const roles = parseRolesField(draft.draftVisibility, section.draftVisibility.value)
  applyField(out, "publishing", "draftVisibility", roles, section.draftVisibility.value)
  const defaultTtl = parseNumberField(draft.previewDefaultTtl, section.previewDefaultTtl.value, "Default preview lifetime", 1)
  const recordTtl = parseNumberField(draft.previewMaxRecordTtl, section.previewMaxRecordTtl.value, "Record preview maximum", 1)
  const projectTtl = parseNumberField(draft.previewMaxProjectTtl, section.previewMaxProjectTtl.value, "Project preview maximum", 1)
  applyField(out, "publishing", "previewDefaultTtl", defaultTtl, section.previewDefaultTtl.value)
  applyField(out, "publishing", "previewMaxRecordTtl", recordTtl, section.previewMaxRecordTtl.value)
  applyField(out, "publishing", "previewMaxProjectTtl", projectTtl, section.previewMaxProjectTtl.value)
  if (defaultTtl.ok && recordTtl.ok && projectTtl.ok) {
    const ceiling = Math.max(recordTtl.value, projectTtl.value)
    if (defaultTtl.value > ceiling) {
      out.errors["previewDefaultTtl"] = `Default preview lifetime cannot exceed the longer maximum (${ceiling} seconds).`
    }
  }
  const scope = flagField(draft.previewAllowProjectScope, section.previewAllowProjectScope.value)
  applyField(out, "publishing", "previewAllowProjectScope", scope, section.previewAllowProjectScope.value)
  return finishCheck(out)
}

/** The draft's changes and field errors for the realtime section. */
export function realtimeChanges(section: RealtimeSection, draft: RealtimeDraft): DraftCheck {
  const out = emptyCheck()
  const validChannel = (REALTIME_CHANNEL_MODES as readonly string[]).includes(draft.channels)
  const channels: FieldParse<RealtimeChannelMode> = validChannel
    ? { dirty: draft.channels !== section.channels.value, ok: true, value: draft.channels }
    : { dirty: true, ok: false, error: 'Channels must be "open" or "declared".' }
  applyField(out, "realtime", "channels", channels, section.channels.value)
  const recheck = parseNumberField(
    draft.recheckSeconds,
    section.recheckSeconds.value,
    "Recheck interval",
    1,
    MAX_RECHECK_SECONDS,
  )
  applyField(out, "realtime", "recheckSeconds", recheck, section.recheckSeconds.value)
  return finishCheck(out)
}

/** The host characters a frame-ancestors source may hold; anything else could start another directive. */
const FRAME_ORIGIN = /^https?:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/

/** The typed list as origins, lower-cased, without a trailing slash and each once; or the first line that is not one. */
function parseOriginsField(raw: string, current: readonly string[]): FieldParse<string[]> {
  const lines = raw.split(/[\n,]/).map((line) => line.trim()).filter((line) => line !== "")
  const origins = [...new Set(lines.map((line) => line.toLowerCase().replace(/\/$/, "")))]
  const dirty = !sameJson(origins, [...current])
  const bad = origins.findIndex((origin) => origin !== "*" && !FRAME_ORIGIN.test(origin))
  if (bad !== -1) {
    return { dirty: true, ok: false, error: `"${origins[bad]}" is not an origin. Use https://example.com with no path, or * for any site.` }
  }
  if (origins.length > MAX_FRAME_ANCESTORS) return { dirty: true, ok: false, error: `List at most ${MAX_FRAME_ANCESTORS} origins.` }
  return { dirty, ok: true, value: origins }
}

/** The draft's changes and field errors for the hosted site section. */
export function siteChanges(section: SiteSection, draft: SiteDraft): DraftCheck {
  const out = emptyCheck()
  const origins = parseOriginsField(draft.frameAncestors, section.frameAncestors.value)
  applyField(out, "site", "frameAncestors", origins, section.frameAncestors.value)
  return finishCheck(out)
}

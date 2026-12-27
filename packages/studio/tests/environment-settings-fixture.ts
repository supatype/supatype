import type {
  AppMcpLimits,
  AppMcpSection,
  EnvironmentSettingsSnapshot,
  PublishingSection,
  RealtimeSection,
  SettingEntry,
  SiteSection,
} from "../src/lib/environment-settings.js"

/** One setting entry with the product defaults, plus whatever the test sets. */
export function entry<T>(value: T, over: Partial<SettingEntry<T>> = {}): SettingEntry<T> {
  return { value, source: "default", locked: false, unlocked: false, configValue: null, ...over }
}

/** A complete settings snapshot with product defaults, plus any section patches. */
export function makeSnapshot(over: {
  appMcp?: Partial<AppMcpSection>
  publishing?: Partial<PublishingSection>
  realtime?: Partial<RealtimeSection>
  /** Left out unless given, as from a host without the hosted site settings. */
  site?: Partial<SiteSection>
  environment?: string
} = {}): EnvironmentSettingsSnapshot {
  return {
    environment: over.environment ?? "production",
    appMcp: {
      enabled: entry(false),
      name: entry<string | null>(null),
      instructions: entry<string | null>(null),
      consentUrl: entry<string | null>(null),
      dynamicRegistration: entry(true),
      limits: entry<AppMcpLimits>({}),
      ...over.appMcp,
    },
    publishing: {
      draftVisibility: entry(["admin", "developer", "editor"]),
      previewDefaultTtl: entry(900),
      previewMaxRecordTtl: entry(604_800),
      previewMaxProjectTtl: entry(86_400),
      previewAllowProjectScope: entry(true),
      ...over.publishing,
    },
    realtime: {
      channels: entry<"open" | "declared">("open"),
      recheckSeconds: entry(300),
      ...over.realtime,
    },
    ...(over.site !== undefined && { site: { frameAncestors: entry<string[]>([]), ...over.site } }),
  }
}

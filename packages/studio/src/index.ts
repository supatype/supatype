// ─── @supatype/studio ─────────────────────────────────────────────────────────
// Library entry point for consuming the studio as a package.
// The cloud studio (or any host app) imports from this barrel.

// Core component
export { StudioCore } from "./StudioCore.js"
export type { SizeFigure, SizeReadout, SizeSource } from "./lib/size-source.js"

// Types
export type {
  StudioCoreProps,
  StudioExtension,
  StudioAssistant,
  StudioAssistantSubject,
  NoModelsGuideProps,
  NoModelsSurface,
  RouteExtension,
  SidebarSection,
  StudioMode,
  NavItem,
  AdminConfig,
  ModelConfig,
  GlobalConfig,
  FieldConfig,
  WidgetType,
  SupatypeClient,
  ProjectConnection,
} from "./types.js"

// The Static site group's host interface: what a host gives StudioCore as `staticSite`.
export type {
  StaticSiteHost,
  StaticSiteOverview,
  StaticSiteSettings,
  StaticSiteMode,
  StaticSiteSettingKey,
  SiteHeader,
  LiveSite,
  HostRead,
} from "./lib/static-site-host.js"

// The Content rebuilds card, for a host that shows it outside the Static site Overview (Cloud, with its
// deployments): it takes the routes it reads and acts through as `api`.
export { ContentRebuildsCard, ClientContentRebuilds, type ContentRebuildsProps } from "./components/static-site/ContentRebuildsCard.js"
export { siteRebuildOffered, siteRebuildSetupOffered } from "./lib/capability-offers.js"
export { clientSiteRebuildsApi, type SiteRebuildsApi } from "./lib/site-rebuilds.js"

// Per-environment settings forms: the host supplies an EnvironmentSettingsApi implementation.
export { EnvironmentSettings, type EnvironmentSettingsProps } from "./components/settings/EnvironmentSettings.js"
export { SettingSourceBadge } from "./components/settings/SettingRow.js"
export {
  appMcpChanges,
  appMcpDraft,
  formatSettingValue,
  publishingChanges,
  publishingDraft,
  REALTIME_CHANNEL_MODES,
  realtimeChanges,
  realtimeDraft,
  SETTING_SECTIONS,
  SETTING_SOURCE_LABEL,
  siteChanges,
  siteDraft,
  SETTING_SOURCES,
  SETTING_SOURCE_VARIANT,
  STUDIO_ROLE_OPTIONS,
  type AppMcpDraft,
  type AppMcpLimits,
  type AppMcpSection,
  type AppMcpSettings,
  type DraftCheck,
  type DraftVisibilityRole,
  type EnvironmentSettingsApi,
  type EnvironmentSettingsSnapshot,
  type LimitsDraft,
  type PublishingDraft,
  type PublishingSection,
  type PublishingSettings,
  type RealtimeChannelMode,
  type RealtimeDraft,
  type RealtimeSection,
  type RealtimeSettings,
  type SettingChange,
  type SettingEntry,
  type SettingEntrySummary,
  type SettingSource,
  type SiteDraft,
  type SiteSection,
  type SiteSettings,
  type SettingsSection,
  type SettingValue,
} from "./lib/environment-settings.js"

export type {
  BlockTypeConfig,
  NavGroup as ConfigNavGroup,
  NavItem as ConfigNavItem,
  LocaleConfigAdmin,
  BrandingConfig,
  LivePreviewConfig,
  LivePreviewLocalePrefix,
  DashboardConfig,
  DashboardBlock,
  DashboardView,
  DASHBOARD_VIEW_LIMITS,
  Tier,
} from "./config.js"

// Hooks
export { AdminConfigContext, useAdminConfig } from "./hooks/useAdminConfig.js"
export { AdminClientContext, useAdminClient } from "./hooks/useAdminClient.js"
export { LocaleContext, useLocale, useLocaleState } from "./hooks/useLocale.js"

// Components
export { Sidebar, getPageTitle } from "./components/Sidebar.js"
export { Icon } from "./components/icons.js"
export { TopBar } from "./components/TopBar.js"
export { ConsentSummary, OAuthConsentCard } from "./components/OAuthConsentCard.js"
export type { ConsentSummaryData, OAuthConsentCardProps, RedirectDisplay } from "./components/OAuthConsentCard.js"
export { ClientTrust } from "./components/OAuthConsentCard.js"
export type { ConsentCardChoices, ConsentCardOptions } from "./components/OAuthConsentCard.js"
// The account-level consent pieces: the organisation picker, the grants list and the scope helpers they share.
export { ConsentOrgPicker } from "./components/ConsentOrgPicker.js"
export type { ConsentOrg, ConsentOrgPickerProps } from "./components/ConsentOrgPicker.js"
export { OAuthGrantList } from "./components/OAuthGrantList.js"
export type { OAuthGrantListProps, OAuthGrantRow, RevokeControl } from "./components/OAuthGrantList.js"
export { DEPLOY_NOTE, DEPLOY_SCOPE, formatGrantScope, grantAccessScope, grantsDeploy, isConsentChoiceValid, parseGrantScope } from "./lib/mcp-grant-scope.js"
export type { GrantScope } from "./lib/mcp-grant-scope.js"
export type { ConsentAction } from "./lib/oauth-consent.js"
// The consent screen's parts, for a host (Cloud) that runs its own consent flow. These names are the
// public surface: ConsentPage is the frame, ConsentNotice and ConsentRefused its states, and
// LinkAccountForm the link sign-in with its `link` function supplied by the host.
export { ConsentNotice, ConsentPage, ConsentRefused, OAuthConsentMissing } from "./components/ConsentPage.js"
export type { ConsentRefusedProps } from "./components/ConsentPage.js"
export { LinkAccountForm } from "./components/LinkAccountPrompt.js"
export type { LinkAccountCopy, LinkAccountFormProps, LinkSignIn } from "./components/LinkAccountPrompt.js"
// The provider buttons and SAML form Studio's sign-in is built from, and what `LinkAccountForm` takes to offer them.
export { SignInMethods } from "./components/SignInMethods.js"
export type { SignInActions } from "./components/SignInMethods.js"
export { providerLabel, studioSignInMethods } from "./lib/studio-sign-in.js"
export { normaliseAuthSettings } from "./hooks/useAuthSettings.js"
export type { AuthSettings } from "./hooks/useAuthSettings.js"
export type { StudioSignInMethods } from "./lib/studio-sign-in.js"
export type { SidebarToggle } from "./components/TopBar.js"
export { StudioConfigError } from "./components/StudioConfigError.js"
export type { StudioConfigErrorKind, StudioConfigErrorProps } from "./components/StudioConfigError.js"
export { mockConfig } from "./fixtures/mockConfig.js"
export { Header } from "./components/Header.js"
export { LocaleSwitcher } from "./components/LocaleSwitcher.js"
export { LivePreviewPane } from "./components/LivePreviewPane.js"
export { SupatypeIcon, SupatypeWordmark } from "./components/SupatypeLogo.js"

// UI primitives
// The primitives Studio is actually built from.
//
// There used to be two of each: a shadcn copy under components/ui/ that this file exported, and the
// one every view imports. Nothing in Studio, the cloud app or this monorepo imported the exported
// pair, so the package advertised components nobody used while the ones it is made of were not
// exported at all. They had already drifted apart on `sm`, `ghost` and `secondary`, and `icon` came
// to mean a 40px square in one and a shrink-wrapped glyph in the other.
//
// Removing them drops CardHeader/CardTitle/CardDescription/CardContent, which have no equivalent
// here and no caller anywhere.
export { Badge, Button, Card, Checkbox, Dialog, DisclosureButton, IconButton, Input, Select, Swatch, Table, TableCard, Tabs, Textarea, Td, Th, tableRowClass } from "./components/ui.js"

export { SectionPanel, type SectionPanelContent, type SectionPanelItem } from "./hooks/useSectionPanel.js"
// Some of Studio's own pages, for a host to show inside a page of its own.
export { StudioPages } from "./StudioPages.js"
export { placeWithin, type StudioPageId } from "./hooks/usePlaces.js"
export { SubNav, SubNavItem } from "./hooks/useSubNav.js"
export { FollowScroll } from "./components/FollowScroll.js"
export { MorePopover } from "./components/MorePopover.js"

// Widgets
export { FieldWidget } from "./widgets/FieldWidget.js"
export { TextWidget } from "./widgets/TextWidget.js"
export { NumberWidget } from "./widgets/NumberWidget.js"
export { BooleanWidget } from "./widgets/BooleanWidget.js"
export { DateWidget } from "./widgets/DateWidget.js"
export { SelectWidget } from "./widgets/SelectWidget.js"
export { ImageWidget } from "./widgets/ImageWidget.js"
export { FileWidget } from "./widgets/FileWidget.js"
export { RelationWidget } from "./widgets/RelationWidget.js"
export { RichTextWidget } from "./widgets/RichTextWidget.js"
export { JsonWidget } from "./widgets/JsonWidget.js"
export { BlocksWidget } from "./widgets/BlocksWidget.js"
export { PublishWidget } from "./widgets/PublishWidget.js"

// Database components
export { ConnectionStringPanel } from "./components/database/ConnectionStringPanel.js"
export type { ConnectionStringPanelProps } from "./components/database/ConnectionStringPanel.js"
export { DatabasePasswordPanel } from "./components/database/DatabasePasswordPanel.js"
export type { DatabasePasswordPanelProps } from "./components/database/DatabasePasswordPanel.js"

// Monitoring components
export { SlowQueryLog } from "./components/monitoring/SlowQueryLog.js"
export type { SlowQueryLogProps } from "./components/monitoring/SlowQueryLog.js"

// Plugin system
export { registerWidget, getWidgetsForType, getWidget } from "./plugins/WidgetRegistry.js"
export type { WidgetEntry, WidgetRegistration } from "./plugins/WidgetRegistry.js"
export { WidgetLoader } from "./plugins/WidgetLoader.js"
export type { WidgetLoaderProps } from "./plugins/WidgetLoader.js"
export { WidgetErrorBoundary } from "./plugins/WidgetErrorBoundary.js"
export type { WidgetErrorBoundaryProps } from "./plugins/WidgetErrorBoundary.js"
export { CompositeFieldGroup } from "./plugins/CompositeFieldGroup.js"
export type { CompositeField, CompositeFieldGroupProps } from "./plugins/CompositeFieldGroup.js"

// Utilities
export { cn } from "./lib/utils.js"
export { normalizeAdminConfig } from "./lib/normalize-admin-config.js"
// The header that asks a Studio request to act in a mode, for a host that builds its own requests (RX4)
export { actingModeHeaders, ACTING_MODE_HEADER } from "./lib/acting-mode.js"

// Editing a project's content on its own site, for a host that frames the site: the hook and the
// panel it draws beside the frame.
export { useSiteEditing } from "./hooks/useSiteEditing.js"
export type { SiteChange, SiteEditing, SiteEditingOptions, SitePanelState } from "./hooks/useSiteEditing.js"
export type { PreviewDraftsAccess } from "./hooks/usePreviewDrafts.js"
export { SiteRecordPanel } from "./components/site/SiteRecordPanel.js"
// Every saved edit waiting to be published, listed and published together, for a host's own screen.
export { PublishChangesButton, type PublishChangesButtonProps } from "./components/PublishChangesButton.js"
// Hears of each save and publish made on Studio's pages, so a host can show its own view of the content again.
export { useOnContentChanged, type ContentChange } from "./lib/content-changes.js"

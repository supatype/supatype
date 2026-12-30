"use client"

import React, { useEffect, useMemo } from "react"
import { Routes, Route, Navigate, Outlet, useNavigate, useLocation, useParams } from "react-router-dom"
import type { SidebarSection, StudioCoreProps, StudioExtension } from "./types.js"
import type { AdminConfig } from "./config.js"
import { AdminConfigContext, useAdminConfig } from "./hooks/useAdminConfig.js"
import { NoModelsGuideContext } from "./hooks/useNoModelsGuide.js"
import { SectionPanelProvider, useSectionPanelContent } from "./hooks/useSectionPanel.js"
import { SubNavProvider } from "./hooks/useSubNav.js"
import { ImmersiveProvider, useIsImmersive } from "./hooks/useImmersive.js"
import { ImmersiveMenu } from "./components/ImmersiveMenu.js"
import { NoModelsState } from "./components/NoModelsPlaceholder.js"
import { ExtensionRoutesContext, routePathOf } from "./hooks/useExtensionRoutes.js"
import { StudioAssistantContext } from "./hooks/useStudioAssistant.js"
import { useMobileNav, type MobileNav } from "./hooks/useMobileNav.js"
import { AdminClientContext, useAdminClient } from "./hooks/useAdminClient.js"
import { LocaleContext, useLocaleState } from "./hooks/useLocale.js"
import { CloudUrlContext } from "./hooks/useCloudUrl.js"
import { PlatformCtx } from "./hooks/usePlatform.js"
import { ConnectionCtx } from "./hooks/useConnection.js"
import { StaticSiteCtx, useOfferedStaticSiteHost, type StaticSiteHost } from "./lib/static-site-host.js"
import { StaticSiteOverview } from "./views/static-site/StaticSiteOverview.js"
import { StaticSiteSettings } from "./views/static-site/StaticSiteSettings.js"
import { SizeSourceCtx } from "./lib/size-source.js"
import { Sidebar, getPageBreadcrumbs, hiddenNavItems } from "./components/Sidebar.js"
import { PageError } from "./components/ui.js"
import { useStudioCapability } from "./hooks/useStudioCapability.js"
import { SecondaryPanel, SectionPanelToggle, hasSectionNav } from "./components/SecondaryPanel.js"
import { TertiaryNav } from "./components/TertiaryNav.js"
import { TopBar } from "./components/TopBar.js"
import {
  ElevatedModeBanner,
  ElevatedNoticeProvider,
} from "./components/ElevatedModeBanner.js"
import { LinkAccountPrompt } from "./components/LinkAccountPrompt.js"
import { SchemaPushNotice } from "./components/SchemaPushNotice.js"
import { RoleGate, type RoleRequirement } from "./components/RoleGate.js"
import { forgetStoredActingModes } from "./lib/acting-mode.js"
import { ROUTE_ALIASES } from "./lib/route-aliases.js"

// Re-export for dev tool views that import useStudioClient
export const useStudioClient = useAdminClient

import { globalConfigAsModel } from "./lib/global-model-config.js"
import { isRecordDraft, type RecordDraft } from "./lib/duplicate-record.js"
import { recordRouteOf } from "./lib/record-key.js"
import { Dashboard } from "./views/Dashboard.js"
import { ListView } from "./views/ListView.js"
import { EditView } from "./views/EditView.js"
import { GlobalEditView } from "./views/GlobalEditView.js"
import { MediaLibrary } from "./views/MediaLibrary.js"
import { VersionHistory } from "./views/VersionHistory.js"

// Developer tool views
import { SchemaView } from "./views/SchemaView.js"
import { DataExplorer } from "./views/DataExplorer.js"
import { SqlRunner } from "./views/SqlRunner.js"
import { MigrationHistory } from "./views/MigrationHistory.js"
import { SeedHistory } from "./views/SeedHistory.js"
import { SchemaObjects } from "./views/SchemaObjects.js"
import { StorageBrowser } from "./views/StorageBrowser.js"
import { ApiDocs } from "./views/ApiDocs.js"
import { RestApiSettings } from "./views/RestApiSettings.js"
import { RestCacheBrowser, physicalTableName } from "./views/RestCacheBrowser.js"
import { GraphQLExplorer } from "./views/GraphQLExplorer.js"
import { GraphQLSettings } from "./views/GraphQLSettings.js"
import { McpSettings } from "./views/McpSettings.js"
import { ModelSchema } from "./views/ModelSchema.js"
import { ModelRules } from "./views/ModelRules.js"
import { ModelApiDocs } from "./views/ModelApiDocs.js"
import { ModelGraphQLDocs } from "./views/ModelGraphQLDocs.js"
import { ModelMcpDocs } from "./views/ModelMcpDocs.js"
import { Settings } from "./views/Settings.js"
import { ComingSoon } from "./views/ComingSoon.js"
import { RealtimeInspector } from "./views/RealtimeInspector.js"
import { EdgeFunctions } from "./views/EdgeFunctions.js"
import { ScheduledJobs } from "./views/ScheduledJobs.js"
import { Webhooks } from "./views/Webhooks.js"
import { Hooks } from "./views/Hooks.js"
import { Topics } from "./views/Topics.js"
import { Queues } from "./views/Queues.js"
import { PluginsMarketplace } from "./views/PluginsMarketplace.js"

// Database sub-pages
import { TablesView } from "./views/database/TablesView.js"
import { ViewsView } from "./views/database/ViewsView.js"
import { FunctionsView } from "./views/database/FunctionsView.js"
import { TriggersView } from "./views/database/TriggersView.js"
import { IndexesView } from "./views/database/IndexesView.js"
import { ConstraintsView } from "./views/database/ConstraintsView.js"
import { TypesView } from "./views/database/TypesView.js"
import { RolesView } from "./views/database/RolesView.js"
import { ExtensionsView } from "./views/database/ExtensionsView.js"

// Auth sub-pages
import { UsersView } from "./views/auth/UsersView.js"
import { PoliciesView } from "./views/auth/PoliciesView.js"
import { ProvidersView } from "./views/auth/ProvidersView.js"
import { ConfigurationView } from "./views/auth/ConfigurationView.js"
import { SsoView } from "./views/auth/SsoView.js"
import { AuthHooksView } from "./views/auth/AuthHooksView.js"
import { AttackProtectionView } from "./views/auth/AttackProtectionView.js"
import { EmailTemplatesView } from "./views/auth/EmailTemplatesView.js"

// Storage sub-pages
import { STORAGE_POLICIES, StoragePoliciesView } from "./views/storage/PoliciesView.js"

// ─── Studio Layout ─────────────────────────────────────────────────────────────

interface StudioLayoutProps {
  extensions?: StudioExtension | undefined
  demoMode?: boolean | undefined
}

/** Keeps the browser tab's title on the current page's breadcrumbs. */
function useDocumentTitle(config: AdminConfig | null, pathname: string, hostSections: readonly SidebarSection[] | undefined): void {
  useEffect(() => {
    if (!config) return
    const crumbs = getPageBreadcrumbs(pathname, config, hostSections)
    const appName = config.branding?.appName ?? "Supatype Studio"
    document.title = [...crumbs, appName].join(" | ")
  }, [pathname, config, hostSections])
}

interface StudioNavProps {
  config: AdminConfig
  extensions: StudioExtension | undefined
  mobileNav: MobileNav
}

/** The phone-width primary menu's id, which the header's burger names as the menu it controls. */
const PRIMARY_MENU_ID = "studio-primary-menu"

/** What the main menu is drawn from: the config, the host's own sections, and the entries this user may not use. */
function useSidebarProps(config: AdminConfig, extensions: StudioExtension | undefined): React.ComponentProps<typeof Sidebar> {
  const capability = useStudioCapability()
  const hasStaticSite = useOfferedStaticSiteHost() !== undefined
  const hiddenNav = useMemo(() => hiddenNavItems(capability, hasStaticSite), [capability, hasStaticSite])
  return { config, extraSections: extensions?.sidebarSections, hiddenItems: hiddenNav }
}

/** The main menu a full screen view slides in over itself: the one {@link StudioNav} docks, from the same props. */
function ShellMenu({ config, extensions }: { config: AdminConfig; extensions: StudioExtension | undefined }): React.ReactElement {
  return <ImmersiveMenu sidebar={useSidebarProps(config, extensions)} />
}

/**
 * Tiers 1 and 2: the primary icon sidebar and the section's own panel.
 *
 * From `md` up both are docked. Below it each is an overlay at the same place, and
 * {@link useMobileNav} keeps at most one of them open.
 */
function StudioNav({ config, extensions, mobileNav }: StudioNavProps): React.ReactElement {
  const sidebarProps = useSidebarProps(config, extensions)
  return (
    <>
      <Sidebar {...sidebarProps} className="hidden md:flex" />
      {mobileNav.open === "primary" && (
        <>
          <div className="fixed inset-0 bg-black/40 z-40 md:hidden" onClick={mobileNav.close} aria-hidden="true" />
          <Sidebar {...sidebarProps} drawer id={PRIMARY_MENU_ID} className="fixed top-14 left-0 h-[calc(100vh-56px)] z-50 md:hidden" />
        </>
      )}
      <SecondaryPanel open={mobileNav.open === "section"} onClose={mobileNav.close} />
    </>
  )
}

/** The page itself, under the notices that describe it. */
function StudioMain(): React.ReactElement {
  // A full screen view (Galley) lays itself out to the window's edges, so the page's padding goes.
  const immersive = useIsImmersive()
  return (
    <main
      id="studio-main"
      className={immersive ? "flex min-h-0 flex-1 flex-col overflow-hidden bg-[hsl(var(--canvas))]" : "flex-1 overflow-y-auto p-6 bg-[hsl(var(--canvas))]"}
    >
      {/* Reading past RLS is legitimate but must never be silent: an empty table
          should never leave you guessing whether it means "no rows" or "no rows
          you can see". Inside the content column, not above the chrome, because
          it describes what is on this page and full-width it displaced the nav.
          Renders only while a view showing project rows is mounted, see
          `useShowsProjectRows`. */}
      <ElevatedModeBanner />
      {/* Unlike the notices beside it, mounted for every view: a refused or failed schema
          push is a claim about the whole project's schema, true on every screen while it
          shows, and it clears itself once a push applies. */}
      <SchemaPushNotice />
      {/* On Cloud, a member with no linked project login is refused project rows;
          this says why where they would be, and links the login. */}
      <LinkAccountPrompt />
      <Outlet />
    </main>
  )
}

/** The shell: top bar, menus and page. A view that asks for the whole window (see `useImmersive`) drops all but the page. */
function StudioShell({ extensions, demoMode }: StudioLayoutProps): React.ReactElement {
  const { pathname } = useLocation()
  const configCtx = React.useContext(AdminConfigContext)
  const mobileNav = useMobileNav()
  const immersive = useIsImmersive()
  const hasPanel = useSectionPanelContent() !== null || hasSectionNav(pathname)
  useDocumentTitle(configCtx, pathname, extensions?.sidebarSections)

  if (!configCtx) {
    return (
      <div className="flex items-center justify-center h-screen bg-background">
        <div className="text-muted-foreground text-sm">Loading project...</div>
      </div>
    )
  }

  return (
    <ElevatedNoticeProvider>
    <div className="flex flex-col h-screen bg-background overflow-hidden">
      {!immersive && (
        <TopBar
          config={configCtx}
          leftItems={extensions?.topBarLeftItems}
          extraItems={extensions?.topBarItems}
          hostSections={extensions?.sidebarSections}
          demoMode={demoMode}
          sidebar={{ open: mobileNav.open === "primary", onToggle: () => mobileNav.toggle("primary"), controls: PRIMARY_MENU_ID }}
        />
      )}
      <div className="flex flex-1 overflow-hidden">
        {!immersive && <StudioNav config={configCtx} extensions={extensions} mobileNav={mobileNav} />}
        <ShellMenu config={configCtx} extensions={extensions} />
        {/* Tier 3, the section item's own tabs, over the content */}
        <div className="flex flex-col flex-1 overflow-hidden">
          {!immersive && (
            <TertiaryNav
              leading={hasPanel
                ? <SectionPanelToggle open={mobileNav.open === "section"} onToggle={() => mobileNav.toggle("section")} />
                : undefined}
            />
          )}
          <StudioMain />
        </div>
      </div>
    </div>
    </ElevatedNoticeProvider>
  )
}

function StudioLayout(props: StudioLayoutProps): React.ReactElement {
  return (
    <ImmersiveProvider>
      <SectionPanelProvider>
        <SubNavProvider>
          <StudioShell {...props} />
        </SubNavProvider>
      </SectionPanelProvider>
    </ImmersiveProvider>
  )
}

// ─── Route Wrappers ────────────────────────────────────────────────────────────

/**
 * What each gated screen needs, from the shared role matrix. A screen states its requirement where
 * its route mounts it, so a screen added later is gated by nothing it has not asked for.
 */
const RESPONSE_CACHE: RoleRequirement = { needs: "administer", activity: "manage the response cache" }
const SCHEMA: RoleRequirement = { needs: "schemaView", activity: "view the schema" }
const DATABASE_SCHEMA: RoleRequirement = { needs: "schemaView", activity: "view the database schema" }
const ACCESS_POLICIES: RoleRequirement = { needs: "schemaView", activity: "view access policies" }
const PROJECT_USERS: RoleRequirement = { needs: "manageUsers", activity: "manage the project's users" }
/** The SSO page reads like the members list: a viewer sees the providers, an admin changes them (issue 53). */
const SSO_PROVIDERS: RoleRequirement = { needs: ["manageUsers", "schemaView"], activity: "view the SSO providers" }
const API_SETTINGS: RoleRequirement = { needs: "administer", activity: "change the API settings" }
const FUNCTIONS: RoleRequirement = { needs: "administer", activity: "manage functions" }
const SCHEDULED_JOBS: RoleRequirement = { needs: "administer", activity: "manage scheduled jobs" }
const WEBHOOKS: RoleRequirement = { needs: "administer", activity: "manage webhooks" }
const REALTIME: RoleRequirement = { needs: "realtimeInspect", activity: "use the Realtime Inspector" }
/** Topics are read through the SQL proxy, so they are for the roles the SQL editor is. */
const TOPICS: RoleRequirement = { needs: "sqlEditor", activity: "browse topics" }
/** Queues are read the same way, and their functions need the service role those roles hold. */
const QUEUES: RoleRequirement = { needs: "sqlEditor", activity: "browse queues" }
const LOGS: RoleRequirement = { needs: "viewLogs", activity: "view logs" }
const STATIC_SITE: RoleRequirement = { needs: "administer", activity: "see the static site" }

/** `element`, for a role that holds what `requirement` needs. */
function gated(requirement: RoleRequirement, element: React.ReactElement): React.ReactElement {
  return <RoleGate {...requirement}>{element}</RoleGate>
}

/** A Static site page, or the project's home when the host says it serves no site here. */
function OfferedStaticSite({ children }: { children: React.ReactElement }): React.ReactElement {
  return useOfferedStaticSiteHost() === undefined ? <Navigate to="/" replace /> : children
}

/**
 * The Static site group's routes, or none when the host gave Studio no host for it. The Deployments
 * route exists only when the host provides the page, so self-host has no such address at all.
 */
function staticSiteRoutes(host: StaticSiteHost | undefined): React.ReactElement[] {
  if (host === undefined) return []
  const Deployments = host.Deployments
  return [
    <Route key="static-site" path="static-site" element={<OfferedStaticSite>{gated(STATIC_SITE, <StaticSiteOverview />)}</OfferedStaticSite>} />,
    <Route key="static-site-settings" path="static-site/settings" element={<OfferedStaticSite>{gated(STATIC_SITE, <StaticSiteSettings />)}</OfferedStaticSite>} />,
    ...(Deployments !== undefined
      ? [<Route key="static-site-deployments" path="static-site/deployments" element={<OfferedStaticSite>{gated(STATIC_SITE, <Deployments />)}</OfferedStaticSite>} />]
      : []),
  ]
}

function ModelsOverview(): React.ReactElement {
  const config = useAdminConfig()
  if (config.models.length > 0) {
    return <Navigate to={`/models/${config.models[0]!.name}`} replace />
  }
  return <NoModelsState surface="models" />
}

function CollectionListRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { model: modelName } = useParams()
  const navigate = useNavigate()
  const model = config.models.find((m) => m.name === modelName)
  if (!model) return <PageError>Model &quot;{modelName}&quot; not found</PageError>
  // Keyed by model: one list's search, sort and page are not another's, and a sort on a column the
  // next model lacks is an error from PostgREST.
  return <ListView key={model.name} model={model} onNavigate={(p) => navigate(p)} />
}

/** Navigates for an edit form, carrying a create form's starting values in the history entry. */
function useEditNavigate(): (path: string, draft?: RecordDraft) => void {
  const navigate = useNavigate()
  return (path, draft) => navigate(path, draft === undefined ? undefined : { state: draft })
}

function CollectionCreateRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { model: modelName } = useParams()
  // History state is whatever the entry holds, so it is checked before it seeds the form.
  const state: unknown = useLocation().state
  const onNavigate = useEditNavigate()
  const model = config.models.find((m) => m.name === modelName)
  if (!model) return <PageError>Model &quot;{modelName}&quot; not found</PageError>
  return <EditView model={model} draft={isRecordDraft(state) ? state : undefined} onNavigate={onNavigate} />
}

/** A record, or its version history: one path segment per key field after the model, then maybe `versions`. */
function CollectionRecordRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { model: modelName } = useParams()
  const location = useLocation()
  const { pathname } = location
  // History state is whatever the entry holds, so it is checked before it seeds the form.
  const state: unknown = location.state
  const onNavigate = useEditNavigate()
  const navigate = useNavigate()
  const model = config.models.find((m) => m.name === modelName)
  if (!model) return <PageError>Model &quot;{modelName}&quot; not found</PageError>
  const record = recordRouteOf(model, pathname)
  if (record === undefined) return <PageError>{model.label} not found</PageError>
  if (record.versions) return <VersionHistory model={model} recordId={record.id} onNavigate={(p) => navigate(p)} />
  // A create whose links failed to save arrives here carrying them, still to be saved.
  // Keyed by the record, so switching to another one starts its form afresh rather than carrying this one's state.
  return <EditView key={`${model.name}/${record.id}`} model={model} recordId={record.id} draft={isRecordDraft(state) ? state : undefined} onNavigate={onNavigate} />
}

function CollectionSchemaRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { model: modelName } = useParams()
  const model = config.models.find((m) => m.name === modelName)
  if (!model) return <PageError>Model &quot;{modelName}&quot; not found</PageError>
  return <ModelSchema model={model} />
}

function CollectionRulesRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { model: modelName } = useParams()
  const model = config.models.find((m) => m.name === modelName)
  if (!model) return <PageError>Model &quot;{modelName}&quot; not found</PageError>
  return <ModelRules model={model} />
}

function CollectionDataRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { model: modelName } = useParams()
  const model = config.models.find((m) => m.name === modelName)
  if (!model) return <PageError>Model &quot;{modelName}&quot; not found</PageError>
  return <DataExplorer key={model.tableName} initialTable={model.tableName} />
}

function CollectionApiRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { model: modelName } = useParams()
  const model = config.models.find((m) => m.name === modelName)
  if (!model) return <PageError>Model &quot;{modelName}&quot; not found</PageError>
  return <ModelApiDocs model={model} />
}

function CollectionGraphQLRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { model: modelName } = useParams()
  const model = config.models.find((m) => m.name === modelName)
  if (!model) return <PageError>Model &quot;{modelName}&quot; not found</PageError>
  return <ModelGraphQLDocs model={model} />
}

function CollectionMcpRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { model: modelName } = useParams()
  const model = config.models.find((m) => m.name === modelName)
  if (!model) return <PageError>Model &quot;{modelName}&quot; not found</PageError>
  return <ModelMcpDocs model={model} />
}

function CollectionCacheRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { model: modelName } = useParams()
  const model = config.models.find((m) => m.name === modelName)
  if (!model) return <PageError>Model &quot;{modelName}&quot; not found</PageError>
  const table = physicalTableName(model.tableName)
  return (
    <RestCacheBrowser
      tableFilter={table}
      title={`${model.label}: Cache`}
      showTableSettings
    />
  )
}

function GlobalCacheRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { name } = useParams()
  const globalConfig = config.globals.find((g) => g.name === name)
  if (!globalConfig) return <PageError>Global &quot;{name}&quot; not found</PageError>
  const table = physicalTableName(globalConfig.tableName)
  return (
    <RestCacheBrowser
      tableFilter={table}
      title={`${globalConfig.label}: Cache`}
      showTableSettings
    />
  )
}

function GlobalsIndexRoute(): React.ReactElement {
  const config = useAdminConfig()
  const first = config.globals[0]
  if (!first) return <Navigate to="/models" replace />
  return <Navigate to={`/models/globals/${first.name}`} replace />
}

function LegacyGlobalRedirect(): React.ReactElement {
  const { name } = useParams()
  if (!name) return <Navigate to="/models/globals" replace />
  return <Navigate to={`/models/globals/${name}`} replace />
}

function GlobalRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { name } = useParams()
  const globalConfig = config.globals.find((g) => g.name === name)
  if (!globalConfig) return <PageError>Global &quot;{name}&quot; not found</PageError>
  // Keyed by the global, so switching to another starts its form afresh and saves into neither other.
  return <GlobalEditView key={globalConfig.name} global={globalConfig} />
}

function GlobalSchemaRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { name } = useParams()
  const globalConfig = config.globals.find((g) => g.name === name)
  if (!globalConfig) return <PageError>Global &quot;{name}&quot; not found</PageError>
  return <ModelSchema model={globalConfigAsModel(globalConfig)} />
}

function GlobalDataRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { name } = useParams()
  const globalConfig = config.globals.find((g) => g.name === name)
  if (!globalConfig) return <PageError>Global &quot;{name}&quot; not found</PageError>
  return <DataExplorer key={globalConfig.tableName} initialTable={globalConfig.tableName} />
}

function GlobalApiRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { name } = useParams()
  const globalConfig = config.globals.find((g) => g.name === name)
  if (!globalConfig) return <PageError>Global &quot;{name}&quot; not found</PageError>
  return <ModelApiDocs model={globalConfigAsModel(globalConfig)} />
}

function GlobalGraphQLRoute(): React.ReactElement {
  const config = useAdminConfig()
  const { name } = useParams()
  const globalConfig = config.globals.find((g) => g.name === name)
  if (!globalConfig) return <PageError>Global &quot;{name}&quot; not found</PageError>
  return <ModelGraphQLDocs model={globalConfigAsModel(globalConfig)} />
}

// ─── StudioCore ────────────────────────────────────────────────────────────────

export function StudioCore({ config, client, extensions, demoMode, cloudUrl, platformUrl, projectRef, environment, connection, staticSite, sizeSource }: StudioCoreProps): React.ReactElement {
  const localeState = useLocaleState(config)
  // A mode an earlier Studio remembered is no longer read; forgetting it once keeps no stale choice.
  useEffect(() => forgetStoredActingModes(), [])

  const extensionRoutes = useMemo(() => extensions?.routes ?? [], [extensions?.routes])
  const served = useMemo(() => new Set(extensionRoutes.map((r) => routePathOf(r.path))), [extensionRoutes])

  let content = (
    <CloudUrlContext.Provider value={cloudUrl}>
    <PlatformCtx.Provider value={{ platformUrl, projectRef, environment }}>
    <ConnectionCtx.Provider value={connection}>
    <StaticSiteCtx.Provider value={staticSite}>
    <SizeSourceCtx.Provider value={sizeSource}>
    <NoModelsGuideContext.Provider value={extensions?.noModelsGuide ?? null}>
    <AdminConfigContext.Provider value={config}>
    <ExtensionRoutesContext.Provider value={served}>
    <StudioAssistantContext.Provider value={extensions?.assistant}>
      <AdminClientContext.Provider value={client}>
        <LocaleContext.Provider value={localeState}>
          <Routes>
            <Route element={<StudioLayout extensions={extensions} demoMode={demoMode} />}>
              {/* Extension routes first: React Router ranks two routes for one path by the order
                  they are declared, so a page a host builds (Cloud's backups) wins over the core
                  placeholder at the same path. See ExtensionRoutesContext. */}
              {extensionRoutes.map((r) => <Route key={r.path} path={r.path} element={r.element} />)}

              {/* CMS */}
              <Route index element={<Dashboard />} />
              <Route path="media" element={<MediaLibrary />} />
              <Route path="models" element={<ModelsOverview />} />
              <Route path="models/globals" element={<GlobalsIndexRoute />} />
              <Route path="models/globals/:name/schema" element={gated(SCHEMA, <GlobalSchemaRoute />)} />
              <Route path="models/globals/:name/data" element={<GlobalDataRoute />} />
              <Route path="models/globals/:name/api" element={<GlobalApiRoute />} />
              <Route path="models/globals/:name/graphql" element={<GlobalGraphQLRoute />} />
              <Route path="models/globals/:name/cache" element={gated(RESPONSE_CACHE, <GlobalCacheRoute />)} />
              <Route path="models/globals/:name" element={<GlobalRoute />} />
              <Route path="models/:model" element={<CollectionListRoute />} />
              <Route path="models/:model/schema"  element={gated(SCHEMA, <CollectionSchemaRoute />)} />
              <Route path="models/:model/rules"   element={gated(SCHEMA, <CollectionRulesRoute />)} />
              <Route path="models/:model/data"    element={<CollectionDataRoute />} />
              <Route path="models/:model/api"     element={<CollectionApiRoute />} />
              <Route path="models/:model/graphql" element={<CollectionGraphQLRoute />} />
              <Route path="models/:model/mcp" element={<CollectionMcpRoute />} />
              <Route path="models/:model/cache" element={gated(RESPONSE_CACHE, <CollectionCacheRoute />)} />
              <Route path="models/:model/create"  element={<CollectionCreateRoute />} />
              <Route path="models/:model/*" element={<CollectionRecordRoute />} />
              <Route path="globals" element={<Navigate to="/models/globals" replace />} />
              <Route path="globals/:name" element={<LegacyGlobalRedirect />} />

              {/* Developer tools: Database */}
              <Route path="database">
                <Route index element={<Navigate to="overview" replace />} />
                <Route path="overview"    element={gated(DATABASE_SCHEMA, <SchemaView />)} />
                <Route path="tables"      element={gated(DATABASE_SCHEMA, <TablesView />)} />
                <Route path="views"       element={gated(DATABASE_SCHEMA, <ViewsView />)} />
                <Route path="functions"   element={gated(DATABASE_SCHEMA, <FunctionsView />)} />
                <Route path="triggers"    element={gated(DATABASE_SCHEMA, <TriggersView />)} />
                <Route path="indexes"     element={gated(DATABASE_SCHEMA, <IndexesView />)} />
                <Route path="constraints" element={gated(DATABASE_SCHEMA, <ConstraintsView />)} />
                <Route path="types"       element={gated(DATABASE_SCHEMA, <TypesView />)} />
                <Route path="roles"       element={gated(DATABASE_SCHEMA, <RolesView />)} />
                <Route path="extensions"  element={gated(DATABASE_SCHEMA, <ExtensionsView />)} />
                <Route path="sql"         element={<SqlRunner />} />
                <Route path="migrations"  element={gated(DATABASE_SCHEMA, <MigrationHistory />)} />
                <Route path="objects"     element={gated(DATABASE_SCHEMA, <SchemaObjects />)} />
                <Route path="seeds"       element={gated(DATABASE_SCHEMA, <SeedHistory />)} />
                <Route path="wrappers"    element={<ComingSoon title="Database Wrappers" description="Connect to external data sources (Postgres FDW, S3, BigQuery, Stripe). Coming soon." />} />
                <Route path="replication" element={<ComingSoon title="Read Replicas" description="Cross-region read replicas, publication management, replication slot monitoring. Coming soon." />} />
                <Route path="warehouse"   element={<ComingSoon title="Analytical Warehouse" description="Columnar OLAP engine for analytics queries without impacting OLTP. Coming soon." />} />
                <Route path="backups"     element={<ComingSoon title="Backups" description="Point-in-time recovery and scheduled database backups." />} />
              </Route>
              <Route path="data" element={<DataExplorer />} />

              {/* Media & Storage */}
              <Route path="media-storage" element={<Navigate to="/media-storage/default/files" replace />} />
              <Route path="media-storage/:bucket" element={<Navigate to="files" replace />} />
              <Route path="media-storage/:bucket/files" element={<StorageBrowser />} />
              <Route path="media-storage/:bucket/policies" element={gated(STORAGE_POLICIES, <StoragePoliciesView />)} />
              <Route path="media-storage/policies" element={<Navigate to="/media-storage/default/policies" replace />} />

              {/* Authentication */}
              <Route path="authentication" element={<Navigate to="/authentication/users" replace />} />
              <Route path="authentication/users"           element={gated(PROJECT_USERS, <UsersView />)} />
              <Route path="authentication/policies"        element={gated(ACCESS_POLICIES, <PoliciesView />)} />
              <Route path="authentication/providers"       element={gated(PROJECT_USERS, <ProvidersView />)} />
              <Route path="authentication/configuration"   element={gated(PROJECT_USERS, <ConfigurationView />)} />
              <Route path="authentication/email-templates" element={gated(PROJECT_USERS, <EmailTemplatesView />)} />
              <Route path="authentication/hooks"           element={gated(PROJECT_USERS, <AuthHooksView />)} />
              <Route path="authentication/sso"             element={gated(SSO_PROVIDERS, <SsoView />)} />
              <Route path="authentication/security"        element={gated(PROJECT_USERS, <AttackProtectionView />)} />

              {/* Observability (Logs + Metrics + Advisors) */}
              <Route path="observability">
                <Route index element={<Navigate to="logs" replace />} />
                <Route path="logs" element={<Navigate to="api" replace />} />
                {/* Nothing records API requests yet. This mounted a log table over a list that never
                    filled, which read as a project nobody had called. */}
                <Route path="logs/api"       element={gated(LOGS, <ComingSoon title="API Logs" description="Request logging is coming soon." />)} />
                <Route path="logs/auth"      element={<ComingSoon title="Auth Logs" description="Auth event logging is coming soon." />} />
                <Route path="logs/storage"   element={<ComingSoon title="Storage Logs" description="Storage access logging is coming soon." />} />
                {/* Shipped: the tail lives on the function itself, beside invoke and env, because a
                    log is about one function rather than about the project. This route existed
                    saying the feature was "coming in Phase 30", which is now simply false, so it
                    sends people to the thing that works. */}
                <Route path="logs/functions" element={<Navigate to="/edge-functions" replace />} />
                <Route path="logs/realtime"  element={<ComingSoon title="Realtime Logs" description="Realtime connection logs are coming soon." />} />
                <Route path="logs/postgres"  element={<ComingSoon title="Postgres Logs" description="Database server logs are coming soon." />} />
                <Route path="metrics"   element={<ComingSoon title="Metrics" description="Metrics, traces, and alerts for your database and API infrastructure. Coming soon." />} />
                <Route path="advisors"  element={<ComingSoon title="Advisors" description="Performance, security, and schema recommendations powered by your live database. Coming soon." />} />
              </Route>

              {/* Legacy log/advisor/observability redirects */}
              <Route path="logs" element={<Navigate to="/observability/logs" replace />} />
              <Route path="logs/api"       element={<Navigate to="/observability/logs/api"       replace />} />
              <Route path="logs/auth"      element={<Navigate to="/observability/logs/auth"      replace />} />
              <Route path="logs/storage"   element={<Navigate to="/observability/logs/storage"   replace />} />
              <Route path="logs/functions" element={<Navigate to="/observability/logs/functions" replace />} />
              <Route path="logs/realtime"  element={<Navigate to="/observability/logs/realtime"  replace />} />
              <Route path="logs/postgres"  element={<Navigate to="/observability/logs/postgres"  replace />} />

              {/* Settings */}
              <Route path="settings"       element={<Settings demoMode={demoMode ?? false} />} />

              {/* Platform features */}
              <Route path="email"          element={<ComingSoon title="Email" description="Configure transactional email providers, templates, and delivery settings. Coming soon." />} />
              {Object.entries(ROUTE_ALIASES).map(([path, to]) => (
                <Route key={path} path={path} element={<Navigate to={to} replace />} />
              ))}
              <Route path="edge-functions" element={gated(FUNCTIONS, <EdgeFunctions />)} />
              <Route path="edge-functions/:functionSlug" element={gated(FUNCTIONS, <EdgeFunctions />)} />
              <Route path="edge-functions/:functionSlug/:tab" element={gated(FUNCTIONS, <EdgeFunctions />)} />
              {staticSiteRoutes(staticSite)}
              <Route path="hooks" element={gated(FUNCTIONS, <Hooks />)} />
              {/* The Inspector where this deployment's control plane serves it, "coming soon" where it
                  does not (Phase-08 Appendix A). Settings and metrics are a later release. */}
              <Route path="realtime"          element={gated(REALTIME, <RealtimeInspector demoMode={demoMode ?? false} />)} />
              <Route path="realtime/settings" element={<ComingSoon title="Realtime Settings" description="Realtime settings are coming in a later release." />} />
              <Route path="realtime/metrics"  element={<ComingSoon title="Realtime Metrics" description="Connection, throughput and latency charts are coming in a later release." />} />
              <Route path="realtime/:tab"     element={gated(REALTIME, <RealtimeInspector demoMode={demoMode ?? false} />)} />
              <Route path="topics"         element={gated(TOPICS, <Topics page="overview" />)} />
              <Route path="topics/events"  element={gated(TOPICS, <Topics page="events" />)} />
              <Route path="topics/groups"  element={gated(TOPICS, <Topics page="groups" />)} />
              <Route path="topics/sync-errors" element={gated(TOPICS, <Topics page="sync-errors" />)} />
              <Route path="topics/connect" element={gated(TOPICS, <Topics page="connect" />)} />
              <Route path="queues"         element={gated(QUEUES, <Queues page="overview" />)} />
              <Route path="queues/messages" element={gated(QUEUES, <Queues page="messages" />)} />
              <Route path="queues/dead-letters" element={gated(QUEUES, <Queues page="dead-letters" />)} />
              <Route path="plugins"        element={<PluginsMarketplace />} />
              <Route path="webhooks"       element={gated(WEBHOOKS, <Webhooks />)} />
              <Route path="jobs"           element={gated(SCHEDULED_JOBS, <ScheduledJobs />)} />

              {/* Intelligence (AI & Agents) */}
              <Route path="ai" element={<Navigate to="/ai/usage" replace />} />
              <Route path="ai/usage"   element={<ComingSoon title="AI Usage" description="Track AI call volume, feature breakdown, and spending caps across schema generation, migration copilot, content assist, and RAG. Coming soon." />} />
              <Route path="ai/vectors" element={<ComingSoon title="Vector Management" description="Embedding browser, similarity search tester, index management, and vector space visualisation. Coming soon." />} />
              <Route path="ai/rag"     element={<ComingSoon title="RAG Pipeline" description="Schema-declared retrieval-augmented generation. Embed content from any model's fields, search by semantic meaning, and ground LLM answers in your real data, with RLS enforced automatically. Coming soon." />} />
              <Route path="ai/agents" element={<Navigate to="/ai/agents/list" replace />} />
              <Route path="ai/agents/list"       element={<ComingSoon title="Agents" description="Declare LLM agents in your schema with tools, access rules, and triggers. Platform agents run on schedules or database events. User-facing agents are callable via the SDK. Coming soon." />} />
              <Route path="ai/agents/runs"       element={<ComingSoon title="Agent Run History" description="Step-by-step tool call history for every agent run, trigger source, cost estimate, injection detection alerts, and full conversation archive. Coming soon." />} />
              <Route path="ai/agents/playground" element={<ComingSoon title="Agent Playground" description="Run any declared agent from Studio with a custom input. Streams tool calls and the final answer in real time. Coming soon." />} />

              {/* Commerce, Analytics, Branching, Integrations */}
              <Route path="commerce"     element={<ComingSoon title="Commerce" description="Order management, subscription billing, Stripe Connect payouts, and revenue analytics. Coming soon." />} />
              <Route path="analytics"    element={<ComingSoon title="Analytics" description="Auto-generated dashboards from your schema, KPI cards, time-series charts, and CSV export. Coming soon." />} />
              <Route path="branching"    element={<ComingSoon title="Branching & Environments" description="Schema-aware preview environments, branch diff view, and one-click merge. Coming soon." />} />
              <Route path="integrations" element={<ComingSoon title="Integrations" description="Connect GitHub for CI/CD deployments and Vercel for preview environment sync. Coming soon." />} />
              <Route path="audit"        element={<ComingSoon title="Audit Log" description="Immutable log of all data changes with before/after snapshots and user attribution. Coming soon." />} />

              {/* Legacy observability/advisor redirects */}
              <Route path="advisors"      element={<Navigate to="/observability/advisors"  replace />} />

              {/* API section */}
              <Route path="api" element={<Navigate to="/api/rest" replace />} />
              <Route path="api/rest" element={<ApiDocs />} />
              <Route path="api/rest/settings" element={gated(API_SETTINGS, <RestApiSettings />)} />
              <Route path="api/rest/cache" element={gated(RESPONSE_CACHE, <RestCacheBrowser title="REST API Cache" />)} />
              <Route path="api/graphql" element={<GraphQLExplorer />} />
              <Route path="api/graphql/settings" element={gated(API_SETTINGS, <GraphQLSettings />)} />
              <Route path="api/mcp" element={gated(API_SETTINGS, <McpSettings />)} />

              {/* Legacy / redirect paths */}
              <Route path="schema"             element={<Navigate to="/database/overview"   replace />} />
              <Route path="migrations"         element={<Navigate to="/database/migrations" replace />} />
              <Route path="api-docs"           element={<Navigate to="/api/rest"            replace />} />
              <Route path="dev/sql"            element={<Navigate to="/database/sql"        replace />} />
              <Route path="dev/storage"        element={<Navigate to="/media-storage"       replace />} />
              <Route path="dev/auth"           element={<Navigate to="/authentication"      replace />} />
              <Route path="dev/functions"      element={<Navigate to="/edge-functions"      replace />} />
              <Route path="dev/api"            element={<Navigate to="/api/rest"            replace />} />
              <Route path="dev/database"       element={<Navigate to="/database/sql"        replace />} />
              <Route path="dev/media-storage"  element={<Navigate to="/media-storage"       replace />} />
              <Route path="dev/authentication" element={<Navigate to="/authentication"      replace />} />
              <Route path="dev/edge-functions" element={<Navigate to="/edge-functions"      replace />} />
              <Route path="dev/api-docs"       element={<Navigate to="/api/rest"            replace />} />
              <Route path="dev/realtime"       element={<Navigate to="/realtime"            replace />} />
              <Route path="dev/plugins"        element={<Navigate to="/plugins"             replace />} />
              <Route path="dev/advisors"       element={<Navigate to="/observability/advisors" replace />} />
              <Route path="dev/observability"  element={<Navigate to="/observability/metrics"  replace />} />
              <Route path="dev/logs"           element={<Navigate to="/observability/logs"     replace />} />
              <Route path="dev/settings"       element={<Navigate to="/settings"            replace />} />
              <Route path="dev/email"          element={<Navigate to="/email"               replace />} />
              <Route path="dev/schema"         element={<Navigate to="/database/overview"   replace />} />
              <Route path="dev/data"           element={<Navigate to="/data"                replace />} />
              <Route path="dev/migrations"     element={<Navigate to="/database/migrations" replace />} />

              {/* 404 */}
              <Route path="*" element={<PageError>Page not found</PageError>} />
            </Route>
          </Routes>
        </LocaleContext.Provider>
      </AdminClientContext.Provider>
    </StudioAssistantContext.Provider>
    </ExtensionRoutesContext.Provider>
    </AdminConfigContext.Provider>
    </NoModelsGuideContext.Provider>
    </SizeSourceCtx.Provider>
    </StaticSiteCtx.Provider>
    </ConnectionCtx.Provider>
    </PlatformCtx.Provider>
    </CloudUrlContext.Provider>
  )

  if (extensions?.providers) {
    for (let i = extensions.providers.length - 1; i >= 0; i--) {
      const Provider = extensions.providers[i]!
      content = <Provider>{content}</Provider>
    }
  }

  return content
}

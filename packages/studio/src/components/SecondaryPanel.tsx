"use client"

import React from "react"
import { useNavigate, useLocation } from "react-router-dom"
import { AdminConfigContext } from "../hooks/useAdminConfig.js"
import { useStudioClient } from "../StudioCore.js"
import { useApiQuery } from "../hooks/useApiQuery.js"
import type { AdminConfig } from "../config.js"
import { cn } from "../lib/utils.js"
import { isJsonObject, isShape, isString, type Guard } from "../lib/json.js"
import { functionsAdminError, functionsAdminFetch } from "../lib/functions-admin.js"
import { Button, IconButton, ListButton, NAV_RAIL } from "./ui.js"
import { Icon, IconList, IconPanel, IconPlus } from "./icons.js"
import { useStoredSwitch } from "../hooks/useStoredSwitch.js"
import { useSectionPanelContent, type SectionPanelContent } from "../hooks/useSectionPanel.js"
import { useInspectorAvailability, type InspectorAvailability } from "../hooks/useInspectorAvailability.js"
import { useStudioCapability } from "../hooks/useStudioCapability.js"
import { SQL_EDITOR_HREF, sqlEditorOffered } from "../lib/sql-editor-access.js"
import { bucketManagementOffered } from "../lib/capability-offers.js"
import { useStaticSiteHost, type StaticSiteHost } from "../lib/static-site-host.js"
import { staticSitePages } from "../lib/static-site.js"
import { useExtensionServes } from "../hooks/useExtensionRoutes.js"

/** The label of a group of pages not built yet. */
const COMING_SOON = "Coming Soon"

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Why a destination cannot be opened: it is not built yet, on self-host or on Cloud.
 *
 * It is not hidden. An entry that vanishes teaches nothing: somebody looking for backups concludes
 * Supatype will never have them. So the item stays, cannot be clicked, and says it is coming. The
 * nav is the roadmap people actually read.
 *
 * There is deliberately no "available on Cloud" variant. Replication, Warehouse, Backups, SSO and
 * AI Usage once carried one, and none of them existed on Cloud either, so self-host was being told
 * it lacked something nobody had. An entry only says Cloud has a feature when Cloud runs it.
 */
type Availability = { note: string }

type NavItem = {
  label: string
  href: string
  activeWhen?: (path: string, search: string) => boolean
  /** Absent when the item works here, which is the common case. */
  unavailable?: Availability
}
type NavGroup = { label?: string; items: NavItem[] }
type SectionDef = { title: string; groups: NavGroup[] }
interface FunctionMeta {
  name: string
}
const isFunctionMeta: Guard<FunctionMeta> = isShape({ name: isString })
interface StorageBucketMeta {
  id: string
  name: string
  public: boolean
}

// ─── Static section definitions ───────────────────────────────────────────────

const STATIC_SECTIONS: Record<string, SectionDef> = {
  database: {
    title: "Database",
    groups: [
      {
        items: [
          { label: "Overview",   href: "/database/overview" },
          { label: "Tables",     href: "/database/tables" },
          { label: "Views",      href: "/database/views" },
          { label: "Functions",  href: "/database/functions" },
          { label: "Triggers",   href: "/database/triggers" },
          { label: "Indexes",    href: "/database/indexes" },
          { label: "Constraints", href: "/database/constraints" },
          { label: "Types",      href: "/database/types" },
          { label: "Roles",      href: "/database/roles" },
          { label: "Extensions", href: "/database/extensions" },
        ],
      },
      {
        label: "Tools",
        items: [
          { label: "SQL Runner",  href: "/database/sql" },
          { label: "Migrations",  href: "/database/migrations" },
          { label: "Schema objects", href: "/database/objects" },
          { label: "Seeds",       href: "/database/seeds" },
        ],
      },
      {
        label: COMING_SOON,
        items: [
          { label: "Wrappers",    href: "/database/wrappers", unavailable: { note: "Foreign data wrappers are not built yet" } },
          { label: "Replication", href: "/database/replication", unavailable: { note: "Read replicas are coming soon" } },
          { label: "Warehouse",   href: "/database/warehouse", unavailable: { note: "The analytical warehouse is coming soon" } },
          { label: "Backups",     href: "/database/backups", unavailable: { note: "Managed backups are coming soon" } },
        ],
      },
    ],
  },
  topics: {
    title: "Topics",
    groups: [
      {
        items: [
          { label: "Overview", href: "/topics" },
          { label: "Events",   href: "/topics/events" },
          { label: "Groups",   href: "/topics/groups" },
          { label: "Sync errors", href: "/topics/sync-errors" },
          { label: "Connect", href: "/topics/connect" },
        ],
      },
    ],
  },
  queues: {
    title: "Queues",
    groups: [
      {
        items: [
          { label: "Overview", href: "/queues" },
          { label: "Messages", href: "/queues/messages" },
          { label: "Dead letters", href: "/queues/dead-letters" },
        ],
      },
    ],
  },
  settings: {
    title: "Settings",
    groups: [
      {
        items: [
          { label: "General", href: "/settings" },
        ],
      },
      {
        label: "API",
        items: [
          { label: "REST", href: "/api/rest" },
          { label: "GraphQL", href: "/api/graphql" },
          { label: "App MCP", href: "/api/mcp" },
        ],
      },
    ],
  },
  auth: {
    title: "Authentication",
    groups: [
      {
        items: [
          { label: "Users",            href: "/authentication/users" },
          { label: "Policies",         href: "/authentication/policies" },
          { label: "Providers",        href: "/authentication/providers" },
          { label: "SSO",              href: "/authentication/sso" },
          { label: "Configuration",    href: "/authentication/configuration" },
          { label: "Email Templates",  href: "/authentication/email-templates" },
          { label: "Hooks",            href: "/authentication/hooks" },
          { label: "Attack Protection", href: "/authentication/security" },
        ],
      },
    ],
  },
  storage: {
    title: "Media & Storage",
    groups: [{ items: [] }],
  },
  observability: {
    title: "Observability",
    groups: [{
      items: [
        { label: "Logs",     href: "/observability/logs" },
        { label: "Metrics",  href: "/observability/metrics", unavailable: { note: "Metrics are not built yet" } },
        { label: "Advisors", href: "/observability/advisors", unavailable: { note: "Advisors are not built yet" } },
      ],
    }],
  },
  ai: {
    title: "Intelligence",
    groups: [{
      items: [
        { label: "Usage",   href: "/ai/usage", unavailable: { note: "AI usage tracking is coming soon" } },
        { label: "Vectors", href: "/ai/vectors", unavailable: { note: "Vector management is not built yet" } },
        { label: "RAG",     href: "/ai/rag", unavailable: { note: "RAG pipelines are not built yet" } },
        { label: "Agents",  href: "/ai/agents/list", unavailable: { note: "Agents are not built yet" } },
      ],
    }],
  },
  functions: {
    title: "Edge Functions",
    groups: [
      {
        items: [
          { label: "Functions", href: "/edge-functions" },
        ],
      },
    ],
  },
}

/**
 * `section` with every page the host's extension serves made available: its "coming soon" note
 * dropped, and the item moved out of a group of pages still to come into the group before it, so a
 * page that works is not listed under "Coming Soon". On a host that serves none, nothing changes.
 */
export function withServedPages(section: SectionDef, serves: (href: string) => boolean): SectionDef {
  const groups: NavGroup[] = []
  for (const group of section.groups) {
    const servedHere = group.items.filter((item) => item.unavailable !== undefined && serves(item.href))
    if (servedHere.length === 0) {
      groups.push(group)
      continue
    }
    const available = servedHere.map(({ unavailable: _unavailable, ...item }) => item)
    const rest = group.items.filter((item) => !servedHere.includes(item))
    const previous = groups.at(-1)
    if (group.label === COMING_SOON && previous !== undefined) {
      groups[groups.length - 1] = { ...previous, items: [...previous.items, ...available] }
      if (rest.length > 0) groups.push({ ...group, items: rest })
    } else {
      groups.push({ ...group, items: group.items.map((item) => available.find((a) => a.href === item.href) ?? item) })
    }
  }
  return { ...section, groups }
}

/** The Database section, without the SQL editor for a role that is not offered it (RX1). */
export function databaseSectionFor(capability: { role: string | null; permissions: Record<string, boolean> }): SectionDef {
  const section = STATIC_SECTIONS["database"]!
  if (sqlEditorOffered(capability)) return section
  return {
    ...section,
    groups: section.groups.map((group) => ({ ...group, items: group.items.filter((item) => item.href !== SQL_EDITOR_HREF) })),
  }
}

/**
 * Realtime: the Inspector once this deployment's control plane serves it, "coming soon" until then;
 * settings are a later release either way.
 */
export function buildRealtimeSection(availability: InspectorAvailability): SectionDef {
  const settings: NavItem = { label: "Settings", href: "/realtime/settings", unavailable: { note: "Realtime settings are coming soon" } }
  if (availability === "ready") {
    return {
      title: "Realtime",
      groups: [{
        items: [
          {
            label: "Inspector",
            href: "/realtime/channels",
            activeWhen: (p) => p === "/realtime" || /^\/realtime\/(channels|clients|stream|broadcast)$/.test(p),
          },
          settings,
        ],
      }],
    }
  }
  return {
    title: "Realtime",
    groups: [{
      label: COMING_SOON,
      items: [
        { label: "Inspector", href: "/realtime", unavailable: { note: "The Realtime Inspector is coming soon" } },
        settings,
      ],
    }],
  }
}

// ─── Section detection ────────────────────────────────────────────────────────

function getSectionId(path: string): string | null {
  if (path === "/models" || path.startsWith("/models/")) return "models"
  if (
    path.startsWith("/api") ||
    path === "/settings" ||
    path.startsWith("/settings/")
  ) {
    return "settings"
  }
  if (path.startsWith("/database")) return "database"
  if (path.startsWith("/authentication")) return "auth"
  if (path.startsWith("/media-storage")) return "storage"
  if (path.startsWith("/observability")) return "observability"
  if (path.startsWith("/ai")) return "ai"
  if (path.startsWith("/edge-functions")) return "functions"
  if (path === "/static-site" || path.startsWith("/static-site/")) return "static-site"
  if (path === "/realtime" || path.startsWith("/realtime/")) return "realtime"
  if (path === "/topics" || path.startsWith("/topics/")) return "topics"
  if (path === "/queues" || path.startsWith("/queues/")) return "queues"
  return null
}

/**
 * Whether `path` belongs to a section with its own item list. Only then is there a panel for the
 * phone-width toggle to open: the toggle used to show on every route, so on the dashboard or
 * Webhooks it opened nothing.
 */
export function hasSectionNav(path: string): boolean {
  return getSectionId(path) !== null
}

/** Docked from `md` up, unless it is `overlayOnly`; below it, an overlay under the header while `open`. */
function panelPlacement(open: boolean, overlayOnly: boolean): string {
  if (!open) return "hidden md:flex"
  return cn("flex fixed top-14 left-0 h-[calc(100vh-56px)] z-50", overlayOnly ? "md:hidden" : "md:static md:flex md:h-full")
}

/** The phone-width button that opens this panel. Render it only where {@link hasSectionNav}. */
export function SectionPanelToggle({ open, onToggle }: { open: boolean; onToggle: () => void }): React.ReactElement {
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={onToggle}
      aria-expanded={open}
      aria-label="Toggle section navigation"
      className="md:hidden mr-1 h-8 w-8"
    >
      <IconList size={16} />
    </Button>
  )
}

function matchesHref(href: string, path: string): boolean {
  return path === href || path.startsWith(href + "/") || path.startsWith(href + "?")
}

/**
 * The href of the item a path belongs to, among items with no rule of their own: the longest one
 * that matches. A section whose root item (/static-site) is a prefix of its other pages must not
 * mark the root as current on all of them.
 */
export function longestMatchingHref(section: SectionDef, path: string): string | null {
  const hrefs = section.groups.flatMap((g) => g.items).filter((i) => i.activeWhen === undefined && matchesHref(i.href, path)).map((i) => i.href)
  return hrefs.reduce<string | null>((best, href) => (best === null || href.length > best.length ? href : best), null)
}

/** The Static site group's pages: Deployments only where the host provides it (Cloud). */
export function buildStaticSiteSection(host: StaticSiteHost | undefined): SectionDef {
  const items = host === undefined ? [] : staticSitePages(host).map((page) => ({ ...page }))
  return { title: "Static site", groups: [{ items }] }
}

function buildSettingsSection(): SectionDef {
  return {
    title: "Settings",
    groups: [
      {
        items: [{ label: "General", href: "/settings" }],
      },
      {
        label: "API",
        items: [
          { label: "REST", href: "/api/rest" },
          { label: "GraphQL", href: "/api/graphql" },
          { label: "App MCP", href: "/api/mcp" },
        ],
      },
    ],
  }
}

function buildModelsSection(config: AdminConfig | null): SectionDef {
  const modelItems = (config?.models ?? []).map((m) => ({
    label: m.labelPlural,
    href: `/models/${m.name}`,
    activeWhen: (currentPath: string) => {
      if (currentPath.startsWith("/models/globals")) return false
      const match = currentPath.match(/^\/models\/([^/]+)/)
      return match?.[1] === m.name
    },
  }))
  const globalItems = (config?.globals ?? []).map((g) => ({
    label: g.label,
    href: `/models/globals/${g.name}`,
    activeWhen: (currentPath: string) => {
      const match = currentPath.match(/^\/models\/globals\/([^/]+)/)
      return match?.[1] === g.name
    },
  }))
  const groups: NavGroup[] = [
    {
      label: "Models",
      items: modelItems.length > 0
        ? modelItems
        : [{ label: "No models yet", href: "/models" }],
    },
  ]
  if (globalItems.length > 0) {
    groups.push({ label: "Globals", items: globalItems })
  }
  return { title: "Models", groups }
}

// ─── SecondaryPanel ───────────────────────────────────────────────────────────

interface PanelProps {
  /** Mobile only: show the panel as an overlay. Ignored from `md` up, where it is always docked. */
  open?: boolean
  onClose?: (() => void) | undefined
  /**
   * Drawn in the row of the main menu a full screen view slides in, at every width. The menu owns
   * the dim backdrop and the placement, and picking an entry closes both.
   */
  drawer?: boolean
}

const PANEL_ITEM = "rounded-none px-4 py-1.5 text-[13px]"

function PanelFrame({ title, action, open = false, drawer = false, overlayOnly = false, onClose, children }: PanelProps & {
  title: string
  action?: React.ReactNode
  /** Never docked: from `md` up the panel is closed to icons, drawn apart. */
  overlayOnly?: boolean
  children: React.ReactNode
}): React.ReactElement {
  return (
    <>
      {/* Mobile: dismiss by tapping away, the same gesture the tier-1 sidebar already uses. */}
      {open && !drawer && <div className="fixed inset-0 bg-black/40 z-40 md:hidden" onClick={onClose} aria-hidden="true" />}
      <div
        data-section-panel
        className={cn(
          "w-[200px] shrink-0 border-r border-border/80 bg-background flex-col h-full overflow-hidden",
          drawer ? "flex shadow-xl" : panelPlacement(open, overlayOnly),
        )}
      >
        <div className={cn(NAV_RAIL, "px-4 flex items-center justify-between gap-2")}>
          <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground/80">{title}</h2>
          {action}
        </div>
        <nav className="flex-1 overflow-y-auto py-2" style={{ scrollbarWidth: "none" }}>{children}</nav>
      </div>
    </>
  )
}

/** The panel closed to icons, as wide as the main menu's rail. The names are tooltips. */
function IconStrip({ content: { title, action, items }, icon, onOpen }: { content: SectionPanelContent; icon: string; onOpen: () => void }): React.ReactElement {
  return (
    <div data-section-panel className="hidden md:flex w-[52px] shrink-0 border-r border-border/80 bg-background flex-col h-full overflow-hidden">
      <div className={cn(NAV_RAIL, "flex items-center justify-center")}>
        <IconButton label={`Open ${title}`} onClick={onOpen}><IconPanel /></IconButton>
      </div>
      <nav aria-label={title} className="flex-1 overflow-y-auto px-1 py-2" style={{ scrollbarWidth: "none" }}>
        {action && <ListButton title={action.label} aria-label={action.label} onClick={action.onClick} className="justify-center"><IconPlus size={16} /></ListButton>}
        {items.map((item) => (
          <ListButton key={item.id} selected={item.selected} title={item.label} aria-label={item.label} onClick={item.onSelect} className="justify-center">
            <Icon name={icon} size={16} />
          </ListButton>
        ))}
      </nav>
    </div>
  )
}

/** A host page's list, which closes to icons when the page names one. */
function HostPanel({ content, ...panel }: PanelProps & { content: SectionPanelContent }): React.ReactElement {
  const [closed, setClosed] = useStoredSwitch("supatype.studio.sectionPanelIcons")
  const { icon } = content
  if (icon === undefined || panel.drawer === true) return <HostList {...panel} content={content} />
  return (
    <>
      {closed && <IconStrip content={content} icon={icon} onOpen={() => setClosed(false)} />}
      {(!closed || panel.open === true) && <HostList {...panel} content={content} overlayOnly={closed} onIcons={() => setClosed(true)} />}
    </>
  )
}

/** The list a host page has put here (see {@link SectionPanelContent}). Picking an entry closes the overlay. */
function HostList({ content, onIcons, ...panel }: PanelProps & { content: SectionPanelContent; overlayOnly?: boolean; onIcons?: () => void }): React.ReactElement {
  const { title, action, items, empty } = content
  const after = (act: () => void) => () => { act(); panel.onClose?.() }
  const buttons = (
    <div className="flex items-center gap-1">
      {action && <Button size="xs" onClick={after(action.onClick)}>{action.label}</Button>}
      {onIcons && <IconButton label="Close to icons" className="hidden md:inline-flex -mr-2" onClick={onIcons}><IconPanel /></IconButton>}
    </div>
  )
  return (
    <PanelFrame {...panel} title={title} action={buttons}>
      {items.length === 0 && <p className="px-4 py-1.5 text-[13px] text-muted-foreground">{empty}</p>}
      {items.map((item) => (
        <ListButton key={item.id} selected={item.selected} onClick={after(item.onSelect)} className={PANEL_ITEM}>
          <span className="min-w-0 truncate" title={item.label}>{item.label}</span>
        </ListButton>
      ))}
    </PanelFrame>
  )
}

/** Tier 2: the host page's own list when it has put one here, else the section's. */
export function SecondaryPanel(props: PanelProps): React.ReactElement | null {
  const content = useSectionPanelContent()
  return content === null ? <OwnPanel {...props} /> : <HostPanel {...props} content={content} />
}

/**
 * The section's own list of items.
 *
 * Docked beside the content from `md` up. Below that the viewport cannot afford 200px of
 * permanent chrome next to a content column, so the panel becomes an overlay the caller opens:
 * at 390px the docked panel left the content roughly 190px wide, which is narrower than the
 * headings inside it and wrapped "Job Post: Cache" onto three lines.
 */
function OwnPanel({ open = false, onClose, drawer = false }: PanelProps): React.ReactElement | null {
  const location = useLocation()
  const navigate = useNavigate()
  const client = useStudioClient()
  const config = React.useContext(AdminConfigContext)
  const path = location.pathname
  const search = location.search

  const sectionId = getSectionId(path)
  const { availability: realtimeAvailability } = useInspectorAvailability({ enabled: sectionId === "realtime" })
  const capability = useStudioCapability()
  const staticSiteHost = useStaticSiteHost()
  const serves = useExtensionServes()

  const adminFetch = React.useCallback(
    (adminPath: string, init?: RequestInit) => functionsAdminFetch(client, adminPath, init),
    [client],
  )

  const { data: functionsData, error: functionsError } = useApiQuery<FunctionMeta[]>(
    async () => {
      if (sectionId !== "functions") return []
      const res = await adminFetch("/list")
      if (!res.ok) throw await functionsAdminError(res, "Could not list functions")
      const json = await res.json()
      const data = isJsonObject(json) ? json["data"] : undefined
      return Array.isArray(data) ? data.filter(isFunctionMeta) : []
    },
    [sectionId, adminFetch],
  )
  const { data: storageBuckets } = useApiQuery<StorageBucketMeta[]>(
    async () => {
      if (sectionId !== "storage") return []
      const { data, error } = await client.storage.listBuckets()
      if (error) return []
      return (data ?? []) as StorageBucketMeta[]
    },
    [sectionId, client],
  )

  if (!sectionId) return null

  let section: SectionDef
  const storageMatch = path.match(/^\/media-storage\/([^/]+)\/(files|policies)$/)
  const selectedStorageBucket = storageMatch ? decodeURIComponent(storageMatch[1] ?? "") : null
  const selectedStorageTab = storageMatch?.[2] === "policies" ? "policies" : "files"

  const openCreateBucketFromSecondaryNav = () => {
    const fallbackBucket = selectedStorageBucket ?? storageBuckets?.[0]?.name
    const targetPath = fallbackBucket
      ? `/media-storage/${encodeURIComponent(fallbackBucket)}/${selectedStorageTab}`
      : "/media-storage/default/files"
    navigate(targetPath, { state: { openCreateBucket: true } })
  }

  if (sectionId === "models") {
    section = buildModelsSection(config)
  } else if (sectionId === "functions") {
    const edgeMatch = path.match(/^\/edge-functions\/([^/]+)(?:\/([^/]+))?/)
    const selectedFnSlug = edgeMatch?.[1]
    const tab = edgeMatch?.[2] === "logs"
      ? "logs"
      : edgeMatch?.[2] === "env"
        ? "env"
        : "invoke"
    const items = (functionsData ?? []).map((fn) => ({
      label: fn.name,
      href: `/edge-functions/${encodeURIComponent(fn.name)}/${tab}`,
      activeWhen: (currentPath: string) => {
        const m = currentPath.match(/^\/edge-functions\/([^/]+)/)
        return decodeURIComponent(m?.[1] ?? "") === fn.name
      },
    }))
    section = {
      title: "Edge Functions",
      groups: items.length > 0
        ? [{ items }]
        // A refused list is not an empty one. The view under this link shows the refusal itself.
        : [{ items: [{ label: functionsError ? "Could not load functions" : "No functions yet", href: "/edge-functions" }] }],
    }
    if (!selectedFnSlug && items.length > 0) {
      // Keep panel highlight stable until view syncs URL.
      section.groups[0]!.items[0] = {
        ...section.groups[0]!.items[0]!,
        activeWhen: () => true,
      }
    }
  } else if (sectionId === "storage") {
    const tabItems = (storageBuckets ?? []).map((bucket) => ({
      label: bucket.name,
      href: `/media-storage/${encodeURIComponent(bucket.name)}/${selectedStorageTab}`,
      activeWhen: (currentPath: string) => {
        const current = currentPath.match(/^\/media-storage\/([^/]+)\/(?:files|policies)$/)
        const currentBucket = current ? decodeURIComponent(current[1] ?? "") : null
        return currentBucket === bucket.name || (!currentBucket && selectedStorageBucket === null && (storageBuckets?.[0]?.name === bucket.name))
      },
    }))
    section = {
      title: "Media & Storage",
      groups: tabItems.length > 0
        ? [{ items: tabItems }]
        : [{ items: [{ label: "No buckets yet", href: "/media-storage" }] }],
    }
  } else if (sectionId === "settings") {
    section = buildSettingsSection()
  } else if (sectionId === "realtime") {
    section = buildRealtimeSection(realtimeAvailability)
  } else if (sectionId === "static-site") {
    section = buildStaticSiteSection(staticSiteHost)
  } else {
    section = sectionId === "database" ? databaseSectionFor(capability) : (STATIC_SECTIONS[sectionId] ?? { title: "", groups: [] })
  }
  section = withServedPages(section, serves)

  const claimedHref = longestMatchingHref(section, path)

  return (
    <PanelFrame
      open={open}
      drawer={drawer}
      onClose={onClose}
      title={section.title}
      action={sectionId === "storage" && bucketManagementOffered(capability) && <Button size="xs" onClick={openCreateBucketFromSecondaryNav}>New</Button>}
    >
        {section.groups.map((group, gi) => (
          <div key={gi} className={cn(gi > 0 && "mt-3")}>
            {group.label && (
              <div className="px-4 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/50">
                {group.label}
              </div>
            )}
            {group.items.map((item) => {
              // An item is active if the path matches or starts with it,
              // but for model items we exclude the /schema sub-route so
              // the Editor tab (not Schema tab) stays highlighted here.
              const active = item.activeWhen
                ? item.activeWhen(path, search)
                : item.href === claimedHref

              if (item.unavailable !== undefined) {
                return (
                  <span
                    key={item.href}
                    title={item.unavailable.note}
                    aria-disabled="true"
                    className={cn(
                      "flex items-center justify-between w-full px-4 py-1.5 text-[13px]",
                      "text-muted-foreground/50 cursor-not-allowed select-none",
                    )}
                  >
                    <span className="min-w-0 truncate">{item.label}</span>
                  </span>
                )
              }

              return (
                <ListButton
                  key={item.href}
                  selected={active}
                  onClick={() => { navigate(item.href); if (drawer) onClose?.() }}
                  aria-current={active ? "page" : undefined}
                  className={PANEL_ITEM}
                >
                  {/* One line per entry: a wrapped label reads as a nested item under the one above. */}
                  <span className="min-w-0 truncate" title={item.label}>{item.label}</span>
                </ListButton>
              )
            })}
          </div>
        ))}
    </PanelFrame>
  )
}

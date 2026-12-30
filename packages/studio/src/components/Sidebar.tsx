"use client"

import React, { useState } from "react"
import { useNavigate, useLocation } from "react-router-dom"
import type { AdminConfig } from "../config.js"
import type { SidebarSection } from "../types.js"
import { cn } from "../lib/utils.js"
import { offers, userAdministrationOffered, type OfferedCapability } from "../lib/capability-offers.js"
import { Icon, IconChevronRight } from "./icons.js"
import { ListButton } from "./ui.js"

// ─── Nav definition ───────────────────────────────────────────────────────────

interface NavItemDef {
  id: string
  label: string
  icon: string
  href: string
  /** Nothing behind it is built yet: kept here so it is one line to bring back, never shown in the rail. */
  placeholder?: true
}

type NavEntry = NavItemDef | "separator"

const PRIMARY_NAV_ENTRIES: NavItemDef[] = [
  { id: "dashboard",     label: "Dashboard",        icon: "home",      href: "/" },
  { id: "models",        label: "Models",            icon: "grid",      href: "/models" },
]

const SECONDARY_NAV_ENTRIES: NavEntry[] = [
  { id: "database",      label: "Database",          icon: "database",  href: "/database/overview" },
  { id: "media",         label: "Media & Storage",   icon: "image",     href: "/media-storage" },
  "separator",
  { id: "auth",          label: "Authentication",    icon: "users",     href: "/authentication/users" },
  { id: "email",         label: "Email",             icon: "mail",      href: "/email", placeholder: true },
  "separator",
  { id: "functions",     label: "Edge Functions",    icon: "zap",       href: "/edge-functions" },
  { id: "static-site",   label: "Static site",       icon: "layout",    href: "/static-site" },
  { id: "hooks",         label: "Hooks",             icon: "sliders",       href: "/hooks" },
  { id: "realtime",      label: "Realtime",          icon: "radio",     href: "/realtime" },
  { id: "topics",        label: "Topics",            icon: "layers",    href: "/topics" },
  { id: "queues",        label: "Queues",            icon: "inbox",     href: "/queues" },
  { id: "webhooks",      label: "Webhooks",          icon: "webhook",   href: "/webhooks" },
  { id: "jobs",          label: "Scheduled Jobs",    icon: "clock",     href: "/jobs" },
  "separator",
  { id: "ai",            label: "Intelligence",      icon: "cpu",       href: "/ai/usage", placeholder: true },
  { id: "commerce",      label: "Commerce",          icon: "cart",      href: "/commerce", placeholder: true },
  { id: "analytics",     label: "Analytics",         icon: "barchart",  href: "/analytics", placeholder: true },
  "separator",
  { id: "plugins",       label: "Plugins",           icon: "plug",      href: "/plugins" },
  { id: "branching",     label: "Branching",         icon: "branch",    href: "/branching", placeholder: true },
  { id: "integrations",  label: "Integrations",      icon: "link",      href: "/integrations", placeholder: true },
  "separator",
  { id: "observability", label: "Observability",     icon: "eye",       href: "/observability", placeholder: true },
]

/** The icon the pinned Settings entry draws. */
const SETTINGS_ICON = "settings"

/** The icon of every core rail entry, Settings included: no two may share a drawing. */
export function railIconNames(): string[] {
  const entries = [...PRIMARY_NAV_ENTRIES, ...SECONDARY_NAV_ENTRIES]
  return [...entries.flatMap((entry) => (entry === "separator" ? [] : [entry.icon])), SETTINGS_ICON]
}

// ─── Sidebar props ────────────────────────────────────────────────────────────

/**
 * The nav items a user's capability rules out, once the server has said what it is.
 *
 * Only what the server has refused is hidden: before the capability resolves, and on a deployment
 * that does not report it, everything stays, and the destination says what it can.
 */
export function hiddenNavItems(capability: OfferedCapability, hasStaticSite = true): ReadonlySet<string> {
  const hidden = new Set<string>()
  // The Static site group speaks for a site only a host can describe; with no host there is nothing to show.
  if (!hasStaticSite) hidden.add("static-site")
  if (!offers(capability, "realtimeInspect")) hidden.add("realtime")
  // The project's users are administered by admins and developers; editors and viewers work with content.
  if (!userAdministrationOffered(capability)) hidden.add("auth")
  return hidden
}

interface SidebarProps {
  config: AdminConfig
  extraSections?: SidebarSection[] | undefined
  /** Nav item ids this user may not use (see {@link hiddenNavItems}). */
  hiddenItems?: ReadonlySet<string> | undefined
  className?: string | undefined
  /**
   * The phone-width menu the burger opens. Its labels always show beside the icons: the docked
   * rail reveals them on hover, and a touch screen has no hover, so the drawer was icons only.
   */
  drawer?: boolean | undefined
  /** The drawer's id, which the burger names in `aria-controls`. */
  id?: string | undefined
  /** @deprecated No longer used */
  collapsed?: boolean | undefined
  /** @deprecated No longer used */
  onCollapsedChange?: ((collapsed: boolean) => void) | undefined
}

function isNavActive(item: NavItemDef, path: string): boolean {
  switch (item.id) {
    case "dashboard":
      return path === "/" || path === ""
    case "models":
      return path === "/models" || path.startsWith("/models/")
    case "database":
      return path.startsWith("/database")
    case "auth":
      return path.startsWith("/authentication")
    case "observability":
      return path.startsWith("/observability")
    case "ai":
      return path.startsWith("/ai")
    default:
      if (item.href === "/") return path === "/" || path === ""
      return path === item.href || path.startsWith(`${item.href}/`)
  }
}

function isSettingsActive(path: string): boolean {
  return path === "/settings" || path.startsWith("/settings/") || path.startsWith("/api")
}

/** What every item in one sidebar shares: whether labels show, and how to go somewhere. */
interface ItemContext {
  expanded: boolean
  onNavigate: (href: string) => void
}

interface SidebarItemProps extends ItemContext {
  icon: React.ReactNode
  label: string
  href: string
  active: boolean
  /** The left border that marks the active entry. Settings, pinned apart from the list, has none. */
  marker?: boolean
}

function SidebarItem({ icon, label, href, active, expanded, onNavigate, marker = true }: SidebarItemProps): React.ReactElement {
  return (
    <div className="px-1">
      <ListButton
        selected={active}
        title={!expanded ? label : undefined}
        aria-label={!expanded ? label : undefined}
        onClick={() => onNavigate(href)}
        aria-current={active ? "page" : undefined}
        className={cn(
          // The same padding across, open or closed, so the icon stays put while the rail widens. At
          // px-3 the closed rail's icon sits centred in its 52px.
          "font-normal px-3",
          expanded ? "gap-2.5 py-1.5" : "py-2",
          marker && "border-l-2",
          marker && (active ? "border-l-primary" : "border-l-transparent"),
        )}
      >
        <span className={cn("shrink-0", active ? "opacity-100" : "opacity-60")}>{icon}</span>
        {expanded && (
          <>
            <span className="flex-1 text-left text-[13px] truncate">{label}</span>
            <span className="shrink-0 opacity-30"><IconChevronRight /></span>
          </>
        )}
      </ListButton>
    </div>
  )
}

function navItem(entry: NavItemDef, path: string, ctx: ItemContext): React.ReactElement {
  return (
    <SidebarItem key={entry.id} {...ctx} icon={<Icon name={entry.icon} size={16} />} label={entry.label} href={entry.href} active={isNavActive(entry, path)} />
  )
}

/**
 * The secondary entries this rail shows: placeholders and hidden items dropped, then the dividers
 * those leave at either end or side by side, so a group that lost every item leaves no gap.
 */
function visibleEntries(hiddenItems: ReadonlySet<string> | undefined): NavEntry[] {
  const kept = SECONDARY_NAV_ENTRIES.filter(
    (entry) => entry === "separator" || (entry.placeholder !== true && hiddenItems?.has(entry.id) !== true),
  )
  return kept.filter((entry, i) => entry !== "separator" || (i > 0 && i < kept.length - 1 && kept[i + 1] !== "separator"))
}

function BuiltInEntries({ hiddenItems, path, ctx }: { hiddenItems: ReadonlySet<string> | undefined; path: string; ctx: ItemContext }): React.ReactElement {
  return (
    <>
      {PRIMARY_NAV_ENTRIES.map((entry) => navItem(entry, path, ctx))}
      {visibleEntries(hiddenItems).map((entry, i) =>
        entry === "separator" ? <div key={`sep-${i}`} className="my-1 mx-3 border-t border-border/50" /> : navItem(entry, path, ctx),
      )}
    </>
  )
}

/** The extension item a path belongs to: the longest matching href, so /foo and /foo/bar are never both current. */
function activeExtraHref(sections: readonly SidebarSection[], path: string): string | null {
  const hrefs = sections.flatMap((s) => s.items).map((i) => i.href).filter((href) => path === href || path.startsWith(`${href}/`))
  return hrefs.reduce<string | null>((best, href) => (best === null || href.length > best.length ? href : best), null)
}

function ExtraSections({ sections, path, ctx }: { sections: SidebarSection[] | undefined; path: string; ctx: ItemContext }): React.ReactElement | null {
  if (!sections || sections.length === 0) return null
  const activeHref = activeExtraHref(sections, path)
  return (
    <>
      {sections.map((section) => (
        <React.Fragment key={section.title}>
          <div className="my-1 mx-3 border-t border-border/50" />
          {section.items.map((item) => (
            <SidebarItem key={item.href} {...ctx} icon={<Icon name={item.icon} size={16} />} label={item.label} href={item.href} active={item.href === activeHref} />
          ))}
        </React.Fragment>
      ))}
    </>
  )
}

// ─── Sidebar ──────────────────────────────────────────────────────────────────

export function Sidebar({ extraSections, hiddenItems, className, drawer = false, id }: SidebarProps): React.ReactElement {
  const navigate = useNavigate()
  const path = useLocation().pathname
  const [hovered, setHovered] = useState(false)
  const expanded = drawer || hovered
  const ctx: ItemContext = { expanded, onNavigate: (href) => { navigate(href); setHovered(false) } }

  return (
    // Reserve 52px in the layout, panel floats over content when expanded
    <aside
      id={id}
      className={cn("relative shrink-0 h-full", drawer ? "w-[220px]" : "w-[52px]", className)}
      role="navigation"
      aria-label="Studio navigation"
    >
      {/* Floating panel: 52px, expanding to 220px on hover over the content; always 220px as a drawer */}
      <div
        {...(!drawer && { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) })}
        className={cn(
          "absolute top-0 left-0 h-full flex flex-col bg-background border-r border-border/80 z-50",
          "transition-[width] duration-200 ease-in-out overflow-hidden",
          expanded ? "w-[220px] shadow-xl shadow-black/10" : "w-[52px]",
        )}
      >
        <div className="flex-1 overflow-y-auto py-2" style={{ scrollbarWidth: "none" }}>
          <BuiltInEntries hiddenItems={hiddenItems} path={path} ctx={ctx} />
          <ExtraSections sections={extraSections} path={path} ctx={ctx} />
        </div>
        {/* Pinned: Settings */}
        <div className="border-t border-border shrink-0 py-2">
          <SidebarItem {...ctx} icon={<Icon name={SETTINGS_ICON} size={16} />} label="Settings" href="/settings" active={isSettingsActive(path)} marker={false} />
        </div>
      </div>
    </aside>
  )
}

// ─── getPageTitle (used by TopBar) ────────────────────────────────────────────

/** The first segment of a path: `/ai/usage` is `ai`. */
function topSegment(path: string): string {
  return path.split("/")[1] ?? ""
}

/**
 * The label of the rail entry that owns `path`, matched by its first segment, so a page with no
 * entry in the title tables is still named after the rail item that led to it.
 */
function railLabel(path: string): string | undefined {
  const segment = topSegment(path)
  if (segment === "") return undefined
  const items = [...PRIMARY_NAV_ENTRIES, ...SECONDARY_NAV_ENTRIES].filter(
    (entry): entry is NavItemDef => entry !== "separator",
  )
  return items.find((item) => topSegment(item.href) === segment)?.label
}

/** The label of the host's own sidebar entry that `path` belongs to, so a host's page has a name too. */
function hostLabel(path: string, sections: readonly SidebarSection[]): string | undefined {
  const href = activeExtraHref(sections, path)
  return sections.flatMap((section) => section.items).find((item) => item.href === href)?.label
}

/** The name a rail entry or a host's own entry gives `path`, if either does. */
function entryLabel(path: string, sections: readonly SidebarSection[]): string | undefined {
  return railLabel(path) ?? hostLabel(path, sections)
}

/** `hostSections` are the sections a host adds to the rail (`StudioExtension.sidebarSections`). */
export function getPageTitle(path: string, config: AdminConfig, hostSections: readonly SidebarSection[] = []): string {
  if (path === "/" || path === "") return "Dashboard"

  const collMatch = path.match(/^\/models\/([^/]+)/)
  if (collMatch) {
    const model = config.models.find((m) => m.name === collMatch[1])
    if (model) {
      if (path.endsWith("/create")) return `Create ${model.label}`
      if (path.endsWith("/versions")) return "Version History"
      if (path.endsWith("/api")) return `${model.label}, REST API`
      if (path.endsWith("/graphql")) return `${model.label}, GraphQL`
      if (path.endsWith("/mcp")) return `${model.label}, App MCP`
      if (path.endsWith("/cache")) return `${model.label}, Cache`
      if (path.match(/\/models\/[^/]+\/[^/]+$/)) return `Edit ${model.label}`
      return model.labelPlural
    }
  }
  if (path === "/models") return "Models"

  const globalMatch = path.match(/^\/models\/globals\/([^/]+)/)
  if (globalMatch) {
    const g = config.globals.find((g) => g.name === globalMatch[1])
    if (g) {
      if (path.endsWith("/schema")) return `${g.label}, Schema`
      if (path.endsWith("/data")) return `${g.label}, Data`
      if (path.endsWith("/api")) return `${g.label}, REST API`
      if (path.endsWith("/graphql")) return `${g.label}, GraphQL`
      if (path.endsWith("/cache")) return `${g.label}, Cache`
      return g.label
    }
  }

  const titles: Record<string, string> = {
    "/database":             "Database",
    "/database/overview":    "Overview",
    "/database/sql":         "SQL Runner",
    "/database/migrations":  "Migrations",
    "/database/objects":     "Schema objects",
    "/database/seeds":       "Seeds",
    "/media-storage":        "Media & Storage",
    "/authentication":       "Authentication",
    "/email":                "Email",
    "/edge-functions":       "Edge Functions",
    "/static-site":          "Static site",
    "/static-site/settings": "Static site settings",
    "/static-site/deployments": "Static site deployments",
    "/hooks":                "Hooks",
    "/realtime":             "Realtime",
    "/topics":               "Topics",
    "/topics/events":        "Events",
    "/topics/groups":        "Groups",
    "/topics/sync-errors":   "Sync errors",
    "/topics/connect":       "Connect",
    "/queues":               "Queues",
    "/queues/messages":      "Messages",
    "/queues/dead-letters":  "Dead letters",
    "/plugins":              "Plugins",
    "/observability":              "Observability",
    "/observability/logs":         "Logs",
    "/observability/logs/api":     "API Logs",
    "/observability/logs/auth":    "Auth Logs",
    "/observability/logs/storage": "Storage Logs",
    "/observability/logs/functions": "Edge Function Logs",
    "/observability/logs/realtime":  "Realtime Logs",
    "/observability/logs/postgres":  "Postgres Logs",
    "/observability/metrics":      "Metrics",
    "/observability/advisors":     "Advisors",
    "/api/rest":             "REST API",
    "/api/rest/settings":    "REST API Settings",
    "/api/rest/cache":       "REST API Cache",
    "/api/graphql":          "GraphQL",
    "/api/graphql/settings": "GraphQL Settings",
    "/api/mcp":              "App MCP Settings",
    "/settings":             "Settings",
  }
  return titles[path] ?? entryLabel(path, hostSections) ?? "Studio"
}

export function getPageBreadcrumbs(path: string, config: AdminConfig, hostSections: readonly SidebarSection[] = []): string[] {
  if (path === "/" || path === "") return ["Dashboard"]

  const collMatch = path.match(/^\/models\/([^/]+)/)
  if (collMatch) {
    const model = config.models.find((m) => m.name === collMatch[1])
    if (model) {
      if (path.endsWith("/create")) return ["Models", model.labelPlural, `Create ${model.label}`]
      if (path.endsWith("/versions")) return ["Models", model.labelPlural, "Version History"]
      if (path.endsWith("/api")) return ["Models", model.labelPlural, "REST API"]
      if (path.endsWith("/graphql")) return ["Models", model.labelPlural, "GraphQL"]
      if (path.endsWith("/mcp")) return ["Models", model.labelPlural, "App MCP"]
      if (path.endsWith("/cache")) return ["Models", model.labelPlural, "Cache"]
      if (path.match(/\/models\/[^/]+\/[^/]+$/)) return ["Models", model.labelPlural, `Edit ${model.label}`]
      return ["Models", model.labelPlural]
    }
  }
  if (path === "/models") return ["Models"]

  const globalMatch = path.match(/^\/models\/globals\/([^/]+)/)
  if (globalMatch) {
    const g = config.globals.find((g) => g.name === globalMatch[1])
    if (g) {
      if (path.endsWith("/schema")) return ["Models", g.label, "Schema"]
      if (path.endsWith("/data")) return ["Models", g.label, "Data"]
      if (path.endsWith("/api")) return ["Models", g.label, "REST API"]
      if (path.endsWith("/graphql")) return ["Models", g.label, "GraphQL"]
      if (path.endsWith("/cache")) return ["Models", g.label, "Cache"]
      return ["Models", g.label]
    }
  }

  const breadcrumbs: Record<string, string[]> = {
    "/database":             ["Database"],
    "/database/overview":    ["Database", "Overview"],
    "/database/sql":         ["Database", "SQL Runner"],
    "/database/migrations":  ["Database", "Migrations"],
    "/database/objects":     ["Database", "Schema objects"],
    "/database/seeds":       ["Database", "Seeds"],
    "/media-storage":        ["Media & Storage"],
    "/authentication":       ["Authentication"],
    "/email":                ["Email"],
    "/edge-functions":       ["Edge Functions"],
    "/static-site":          ["Static site", "Overview"],
    "/static-site/settings": ["Static site", "Settings"],
    "/static-site/deployments": ["Static site", "Deployments"],
    "/hooks":                ["Hooks"],
    "/realtime":             ["Realtime"],
    "/topics":               ["Topics"],
    "/topics/events":        ["Topics", "Events"],
    "/topics/groups":        ["Topics", "Groups"],
    "/topics/sync-errors":   ["Topics", "Sync errors"],
    "/topics/connect":       ["Topics", "Connect"],
    "/queues":               ["Queues"],
    "/queues/messages":      ["Queues", "Messages"],
    "/queues/dead-letters":  ["Queues", "Dead letters"],
    "/plugins":              ["Plugins"],
    "/observability":                  ["Observability"],
    "/observability/logs":             ["Observability", "Logs"],
    "/observability/logs/api":         ["Observability", "Logs", "API"],
    "/observability/logs/auth":        ["Observability", "Logs", "Auth"],
    "/observability/logs/storage":     ["Observability", "Logs", "Storage"],
    "/observability/logs/functions":   ["Observability", "Logs", "Edge Functions"],
    "/observability/logs/realtime":    ["Observability", "Logs", "Realtime"],
    "/observability/logs/postgres":    ["Observability", "Logs", "Postgres"],
    "/observability/metrics":          ["Observability", "Metrics"],
    "/observability/advisors":         ["Observability", "Advisors"],
    "/api/rest":             ["API", "REST"],
    "/api/rest/settings":    ["API", "REST", "Settings"],
    "/api/rest/cache":       ["API", "REST", "Cache"],
    "/api/graphql":          ["API", "GraphQL"],
    "/api/graphql/settings": ["API", "GraphQL", "Settings"],
    "/api/mcp":              ["API", "App MCP"],
    "/settings":             ["Settings"],
  }
  const label = entryLabel(path, hostSections)
  return breadcrumbs[path] ?? (label === undefined ? ["Studio"] : [label])
}

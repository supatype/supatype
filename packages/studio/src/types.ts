import type React from "react"

// ─── Extension Types ──────────────────────────────────────────────────────────
// These types define how host applications (e.g. the cloud studio) can extend
// the core studio with additional routes, sidebar sections, and providers.

export type StudioMode = "content" | "developer"

export interface NavItem {
  href: string
  label: string
  icon?: string
}

export interface SidebarSection {
  /** Identifies the section (its React key). It is not displayed: a section is set apart by a divider. */
  title: string
  /** Which sidebar mode shows this section. */
  mode: StudioMode
  items: NavItem[]
}

export interface RouteExtension {
  path: string
  element: React.ReactElement
}

/** Where Studio would otherwise show its built-in "No models defined yet" placeholder. */
export type NoModelsSurface = "dashboard" | "models" | "rest-api" | "graphql" | "schema" | "connect"

export interface NoModelsGuideProps {
  surface: NoModelsSurface
}

/** What the host's assistant is asked about: the record or global open in Galley, and the block selected in it. */
export interface StudioAssistantSubject {
  kind: "record" | "global"
  /** The model's or global's schema name. */
  model: string
  /** Absent for a global or an unsaved record. */
  recordId?: string
  /** The record's title as the form holds it, or a global's label. Absent for an untitled record. */
  title?: string
  /** Absent when no block is selected. */
  block?: {
    /** The record field holding the block, however deeply it is nested. */
    field: string
    /** The block type's name. */
    type: string
    /** The names Studio's breadcrumb shows for the block, outermost first. Labels, not an address. */
    path: string[]
    /** The block's own id. Stored blocks carry none today, so Studio does not set it. */
    id?: string
  }
}

/** A host's assistant, offered in Galley's top bar under the host's own name for it. */
export interface StudioAssistant {
  label: string
  /** Called with what is open. It may leave the page: Studio has already asked about unsaved edits. */
  ask(subject: StudioAssistantSubject): void
}

export interface StudioExtension {
  /** Additional routes to register inside the studio layout. */
  routes?: RouteExtension[]
  /** Additional sidebar nav sections appended after the core nav items. */
  sidebarSections?: SidebarSection[]
  /** Components rendered in the top bar left slot (after the logo and "/"). */
  topBarLeftItems?: React.ComponentType[]
  /** Components rendered in the top bar right side (before the avatar). */
  topBarItems?: React.ComponentType[]
  /** Context providers that wrap the entire studio. Rendered outermost-first. */
  providers?: React.ComponentType<{ children: React.ReactNode }>[]
  /**
   * A host's guide for a project with no models yet, shown in place of the Dashboard, the Models
   * overview, API empty cards and the schema empty state. Cloud uses it to print the exact CLI
   * commands for its project; without one Studio keeps its built-in "push your schema" text.
   */
  noModelsGuide?: React.ComponentType<NoModelsGuideProps>
  /** A host's assistant. Without one Galley offers none. */
  assistant?: StudioAssistant
}

export interface StudioCoreProps {
  /** Admin config for the current project. */
  config: AdminConfig | null
  /** Supatype client instance for data operations. */
  client: SupatypeClient | null
  /** Extensions provided by the host app (e.g. cloud-specific routes, sidebar items). */
  extensions?: StudioExtension
  /** Default sidebar mode. Defaults to "developer". */
  defaultMode?: StudioMode
  /** Self-host: user chose "Explore with sample data", show a demo badge in the shell. */
  demoMode?: boolean
  /**
   * Base URL of the cloud control plane (e.g. https://api.supatype.com).
   * Undefined in self-hosted / local dev mode. Views that require cloud
   * infrastructure use this to detect mode and show an upsell when absent.
   */
  platformUrl?: string
  /**
   * Project ref slug for cloud control-plane API calls (e.g. "kxv4m2np").
   * Required alongside platformUrl.
   */
  projectRef?: string
  /**
   * The environment this Studio is open on ("production", "staging" or "preview"), for the control
   * plane routes that are per environment. Without it the auth pages stay read-only.
   */
  environment?: string
  /**
   * Marketing URL for the Supatype Cloud offering (e.g. https://supatype.com).
   * When set, cloud-upsell screens show a CTA button linking here.
   */
  cloudUrl?: string
  /**
   * The project's public API URL and anon key, which the Connect panel prints into an app's env
   * file. Cloud passes them because its `client.url` is the control-plane proxy path, not the
   * address an app calls. Both are public. Never a service role key. When absent, a self-host
   * Studio falls back to the values injected into its page.
   */
  connection?: ProjectConnection
  /**
   * Who answers the Static site pages (see {@link StaticSiteHost}). Self-host Studio passes the
   * gateway's; Cloud passes the control plane's, with its Deployments page. Without it Studio shows
   * no Static site group: a group claims a site this host has told Studio nothing about.
   */
  staticSite?: StaticSiteHost
  /**
   * Where the Dashboard's Database Size and Storage cards read their figures (see SizeSource).
   * Without one Studio reads the project's own `db_stats` and `storage_stats` functions, which
   * self-host has. Cloud does not expose that schema and passes a source over its metered usage.
   */
  sizeSource?: SizeSource
}

// Re-export config types for convenience
export type { AdminConfig, ModelConfig, GlobalConfig, FieldConfig, WidgetType } from "./config.js"

// Forward-declare the client type so consumers don't need @supatype/client
import type { SupatypeClient } from "@supatype/client"
import type { AdminConfig } from "./config.js"
import type { ProjectConnection } from "./hooks/useConnection.js"
import type { StaticSiteHost } from "./lib/static-site-host.js"
export type { ProjectConnection }
import type { SizeSource } from "./lib/size-source.js"
export type { SizeFigure, SizeReadout, SizeSource } from "./lib/size-source.js"
export type { SupatypeClient }

import type { SupatypeProjectConfig } from "./project-config.js"
import { isJsonObject } from "@supatype/shared"

export const DEFAULT_STUDIO_ADMIN_ROLES = ["admin", "supatype_admin"] as const

/** Studio admin roles from `supatype.config.ts` `admin.roles` or defaults. */
export function studioAdminRoles(cfg: SupatypeProjectConfig): string[] {
  const roles = cfg.admin?.roles
  if (roles !== undefined && roles.length > 0) return roles
  return [...DEFAULT_STUDIO_ADMIN_ROLES]
}

/**
 * The project's Studio settings, as the admin config carries them.
 *
 * The engine derives everything it can from the schema. These cannot be derived from it: which
 * JWT roles may open Studio, the project's name, and where the project's front end renders each
 * model. All are facts about a deployment rather than about a shape, so they live in
 * `supatype.config.ts`. They reach Studio two ways, and both read them from here: folded into the
 * admin-config file the CLI writes, and sent beside the schema so a push stores them in the copy
 * of the admin config the API server serves.
 */
export function studioSettings(cfg: SupatypeProjectConfig): Record<string, unknown> {
  const livePreview = cfg.admin?.livePreview
  return {
    adminRoles: studioAdminRoles(cfg),
    // The project's own name, so Studio's General tab shows it rather than a branding label.
    projectName: cfg.project.name,
    // Omitted rather than written empty: Studio treats an absent entry as "this project has not
    // said", which is what drives the message asking for it.
    ...(livePreview !== undefined && Object.keys(livePreview).length > 0 && { livePreview }),
  }
}

/** Engine admin-config JSON with the project's Studio settings merged in, for the file the CLI writes. */
export function withAdminRoles(admin: unknown, cfg: SupatypeProjectConfig): Record<string, unknown> {
  const base = isJsonObject(admin) ? admin : {}
  return { ...base, ...studioSettings(cfg) }
}

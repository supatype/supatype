import type { SupatypeProjectConfig } from "./project-config.js"
import { isJsonObject } from "@supatype/shared"
import { normalizeRichText } from "./environment-settings.js"

export const DEFAULT_STUDIO_ADMIN_ROLES = ["admin", "supatype_admin"] as const

/** Studio admin roles from `supatype.config.ts` `admin.roles` or defaults. */
export function studioAdminRoles(cfg: SupatypeProjectConfig): string[] {
  const roles = cfg.admin?.roles
  if (roles !== undefined && roles.length > 0) return roles
  return [...DEFAULT_STUDIO_ADMIN_ROLES]
}

/**
 * Merge the project's own settings into engine admin-config JSON for Studio and supatype-server.
 *
 * The engine derives everything it can from the schema. These cannot be derived from it: which
 * JWT roles may open Studio, the project's name, where the project's front end renders each
 * model, and the bucket rich text images go in. All are facts about a deployment rather than about a shape, so they live in
 * `supatype.config.ts` and are folded in here, at the one place the file is written.
 */
export function withAdminRoles(admin: unknown, cfg: SupatypeProjectConfig): Record<string, unknown> {
  const base = isJsonObject(admin) ? admin : {}
  const livePreview = cfg.admin?.livePreview
  const localePrefix = cfg.admin?.livePreviewLocalePrefix
  const patterns = cfg.admin?.patterns
  const richText = normalizeRichText(cfg.admin?.richText ?? {})
  return {
    ...base,
    adminRoles: studioAdminRoles(cfg),
    // The project's own name, so Studio's General tab shows it rather than a branding label.
    projectName: cfg.project.name,
    // Omitted rather than written empty: Studio treats an absent entry as "this project has not
    // said", which is what drives the message asking for it.
    ...(livePreview !== undefined && Object.keys(livePreview).length > 0 && { livePreview }),
    // How `{locale}` in a preview pattern is written. Only meaningful beside `livePreview`, but
    // folded whenever it is set so Studio sees what the project said.
    ...(localePrefix !== undefined && { livePreviewLocalePrefix: localePrefix }),
    // Patterns for the block picker. Omitted when none are declared, so Studio shows no group.
    ...(patterns !== undefined && patterns.length > 0 && { patterns }),
    ...(richText !== undefined && { richText }),
  }
}

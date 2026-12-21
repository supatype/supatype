import type { SupatypeProjectConfig } from "./project-config.js"
import { isJsonObject } from "@supatype/shared"
import { imageHostList } from "@supatype/types/lexical"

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
  const richText = richTextSettings(cfg)
  return {
    ...base,
    adminRoles: studioAdminRoles(cfg),
    // The project's own name, so Studio's General tab shows it rather than a branding label.
    projectName: cfg.project.name,
    // Omitted rather than written empty: Studio treats an absent entry as "this project has not
    // said", which is what drives the message asking for it.
    ...(livePreview !== undefined && Object.keys(livePreview).length > 0 && { livePreview }),
    ...(richText !== undefined && { richText }),
  }
}

/**
 * `admin.richText` with an empty bucket name left out, or nothing when it says nothing. An empty
 * `embeds` list is kept: it says no provider is allowed, which is not the same as saying nothing.
 * `imageHosts` is written in lower case with blanks and repeats dropped, and left out when empty.
 */
function richTextSettings(cfg: SupatypeProjectConfig): Record<string, unknown> | undefined {
  const imageBucket = cfg.admin?.richText?.imageBucket?.trim()
  const embeds = cfg.admin?.richText?.embeds
  const imageHosts = imageHostList(cfg.admin?.richText?.imageHosts ?? [])
  const settings = {
    ...(imageBucket !== undefined && imageBucket !== "" && { imageBucket }),
    ...(embeds !== undefined && { embeds: [...new Set(embeds)] }),
    ...(imageHosts.length > 0 && { imageHosts }),
  }
  return Object.keys(settings).length > 0 ? settings : undefined
}

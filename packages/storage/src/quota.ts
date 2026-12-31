/**
 * The project's storage quota in bytes, from deployment configuration or its tier.
 */
import { config } from "./env.js"

const TIER_STORAGE_QUOTAS: Record<string, number> = {
  free: 1024 * 1024 * 1024,
  pro: 50 * 1024 * 1024 * 1024,
  team: 500 * 1024 * 1024 * 1024,
  enterprise: -1,
}

/** Effective project storage quota in bytes; -1 is unlimited. */
export function effectiveStorageQuota(): number {
  return config.storageQuota ?? TIER_STORAGE_QUOTAS[config.projectTier] ?? -1
}

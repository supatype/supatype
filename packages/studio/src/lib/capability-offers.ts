/**
 * What Studio offers a signed-in user, from the permissions the server reported.
 *
 * One rule for every gate: only what the server has said is hidden. Before the capability
 * resolves, and on a host that does not report it, the control stays, and the server still
 * refuses what it should. The permission names are the shared role matrix's
 * (`role-matrix.json`), which the server enforces on every request.
 */
export interface OfferedCapability {
  role: string | null
  permissions: Record<string, boolean>
}

/** Whether Studio offers what `permission` covers. */
export function offers(capability: OfferedCapability, permission: string): boolean {
  return capability.role === null || capability.permissions[permission] === true
}

/** Creating, changing and deleting storage buckets: admins and developers. Listing them is reading. */
export function bucketManagementOffered(capability: OfferedCapability): boolean {
  return offers(capability, "manageBuckets")
}

/** The project's own users, through its auth admin API: admins and developers. */
export function userAdministrationOffered(capability: OfferedCapability): boolean {
  return offers(capability, "manageUsers")
}

/**
 * Adding, changing, verifying and removing the project's SAML identity providers: owners and admins,
 * the roles that manage Studio's members, since a provider decides who can sign in at all. The auth
 * server refuses these writes to every other role; developers read.
 */
export function ssoProviderChangesOffered(capability: OfferedCapability): boolean {
  return offers(capability, "manageMembers")
}

/** Changing content (rows and files): every role but the viewer, who reads. */
export function contentWriteOffered(capability: OfferedCapability): boolean {
  return offers(capability, "write")
}

/**
 * Pressing Rebuild now on the static site: anyone who may deploy or write content, so editors see
 * their changes go live. Testing the build target and resuming a paused trigger set the target up,
 * so they need `deploy` alone ({@link siteRebuildSetupOffered}).
 */
export function siteRebuildOffered(capability: OfferedCapability): boolean {
  return offers(capability, "deploy") || offers(capability, "write")
}

/** Testing the build target and resuming paused rebuilds: owners, admins and developers. */
export function siteRebuildSetupOffered(capability: OfferedCapability): boolean {
  return offers(capability, "deploy")
}

/** The schema catalogue (Migration History, the schema push status): owners, admins, developers and viewers. */
export function schemaViewOffered(capability: OfferedCapability): boolean {
  return offers(capability, "schemaView")
}

/** The project's API keys: admins and developers. */
export function projectKeysOffered(capability: OfferedCapability): boolean {
  return offers(capability, "manageKeys")
}

/**
 * Changing one user's account (disable, delete, email, password, sessions) when that user holds
 * the Studio role `targetStudioRole`. Only a Studio admin may change an admin's account; the server
 * refuses anyone else (`refusedAdminTarget` in the server's studioauth). Before the caller's role
 * is known the control stays, as every other offer does.
 */
export function adminAccountChangeOffered(capability: OfferedCapability, targetStudioRole: string | null): boolean {
  return targetStudioRole !== "admin" || capability.role === null || capability.role === "admin"
}

/**
 * Disabling or deleting the account `userId`, which Studio offers on anyone's account but the
 * caller's own. The Studio roles page promises nobody can remove their own access, and a caller who
 * disables themselves is signed out with nothing on screen to undo it. Before the caller is known
 * the control stays, as every other offer does.
 */
export function accountRemovalOffered(callerId: string | null, userId: string): boolean {
  return callerId !== userId
}

/** What a non-admin is told on an admin's account, in the server's own words for the refusal. */
export const ADMIN_ACCOUNT_LOCKED = "Only a Studio admin can change another admin's account."

/** Whether Studio offers what any one of `needs` covers. */
export function offersAny(capability: OfferedCapability, needs: string | readonly string[]): boolean {
  return typeof needs === "string" ? offers(capability, needs) : needs.some((need) => offers(capability, need))
}

/** The permission a refusal names: the first of several, any of which would have done. */
export function firstNeed(needs: string | readonly string[]): string {
  return typeof needs === "string" ? needs : (needs[0] ?? "administer")
}

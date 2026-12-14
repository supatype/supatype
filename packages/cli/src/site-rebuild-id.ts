/**
 * The id a content rebuild gives the CI run it starts (`rebuildId` in the request, the
 * `SUPATYPE_REBUILD_ID` variable the workflow passes on). `supatype deploy` sends it with the
 * deployment so the platform can mark that rebuild deployed. A deploy with none is an ordinary one.
 */

/** The variable the workflow sets from the rebuild request's `rebuildId`. */
export const REBUILD_ID_ENV = "SUPATYPE_REBUILD_ID"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The rebuild id in `environment`, or undefined when it is unset or empty (a workflow run by hand
 * passes an empty string). A value that is not a UUID is refused rather than sent: the server
 * refuses it too (`invalid_rebuild_id`), and a deploy should not get as far as a build to learn that.
 */
export function rebuildIdFrom(environment: Readonly<Record<string, string | undefined>>): string | undefined {
  const value = environment[REBUILD_ID_ENV]?.trim()
  if (value === undefined || value === "") return undefined
  if (!UUID.test(value)) throw new Error(`${REBUILD_ID_ENV} must be the rebuildId the rebuild request carried (a UUID), got ${JSON.stringify(value)}`)
  return value.toLowerCase()
}

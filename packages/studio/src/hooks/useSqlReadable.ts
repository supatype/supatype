import { useStudioCapability } from "./useStudioCapability.js"

/**
 * Whether Studio has been told this caller may run SQL. Topics and queues are read through the SQL
 * route, so a panel that sits on another screen (the schema view, the Dashboard) reads nothing until
 * the server has said so: a role it refuses would otherwise be sent a query on every visit.
 */
export function useSqlReadable(): boolean {
  return useStudioCapability().permissions["sqlEditor"] === true
}

/** The hooks a project's integrations run, which the schema does not name and a deploy has to carry. */
import type { IntegrationMap, IntegrationSpec, SourceMap } from "@supatype/types"
import { availableFunctions } from "../functions-discovery.js"

function namedBy(integration: IntegrationSpec): string[] {
  const { events, connection } = integration
  return [
    ...Object.values(events?.handlers ?? {}),
    ...(connection?.setup !== undefined ? [connection.setup] : []),
    ...(connection?.catchUp !== undefined ? [connection.catchUp.handler] : []),
  ]
}

/** Each hook the integrations and the synced models name, once, sorted. */
export function integrationHandlerNames(maps: { integrations: IntegrationMap; sources: SourceMap }): string[] {
  const transforms = Object.values(maps.sources).flatMap((source) => (source.transform === undefined ? [] : [source.transform]))
  return [...new Set([...Object.values(maps.integrations).flatMap(namedBy), ...transforms])].sort()
}

/** A line for each of `names` with no hook in `hooksDir`: what the server would call is not there. */
export function missingHandlerWarnings(names: readonly string[], hooksDir: string): string[] {
  const present = new Set(availableFunctions(hooksDir))
  return names
    .filter((name) => !present.has(name))
    .map((name) => `An integration names the hook "${name}", which this project does not have. What needs it fails until you add it.`)
}

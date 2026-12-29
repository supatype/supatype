/** Which server release a project runs, for the settings only some releases understand. */
import { compareVersions } from "./engine-floor.js"
import type { SupatypeProjectConfig } from "./project-config.js"

/** Server pins that are not a release number, and run the server built from source or the newest. */
const UNNUMBERED_PINS: ReadonlySet<string> = new Set(["local", "latest"])

/** The project's `versions.server`, or undefined when it pins none. */
export function pinnedServerVersion(config: SupatypeProjectConfig): string | undefined {
  const pinned = config.versions?.server?.trim() ?? ""
  return pinned === "" ? undefined : pinned
}

/** Whether `server` is the release `floor` or a later one, taking an unnumbered pin to be. */
export function serverAtLeast(server: string, floor: string): boolean {
  return UNNUMBERED_PINS.has(server) || compareVersions(server, floor) >= 0
}

/**
 * The release an image of ours is tagged with, such as `supatype/server:v2.30.0`, or undefined when
 * the reference names none: a digest, a local build, or someone else's image.
 */
export function serverImageVersion(image: string): string | undefined {
  return /(?:^|\/)supatype\/server:v?(\d+\.\d+\.\d+)(?:$|[@-])/.exec(image.trim())?.[1]
}

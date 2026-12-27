/**
 * The oldest server that sends the worker secret (`SUPATYPE_WORKER_SECRET`). The worker this CLI runs
 * refuses hooks without it, so with an older server every write to a hooked table would fail. An older
 * server is refused before anything starts, whether `versions.server` pins it or a server image set in
 * place of the release's is tagged with it. A project with neither runs the server this release pins
 * (release/images.json), which release-images.test.ts holds at or above this floor.
 */
import type { SupatypeProjectConfig } from "./project-config.js"
import { pinnedServerVersion, serverAtLeast, serverImageVersion } from "./server-version.js"
import { fatalError } from "./ui/fatal.js"

/** Must equal the version of the first server release that sends the header. */
export const SERVER_MIN_FOR_WORKER_SECRET = "2.31.0"

/** The server that will run when it is named, and what names it. An image set by hand beats a pin. */
function namedServer(config: SupatypeProjectConfig, image: string): { version: string; from: string } | undefined {
  if (image !== "") {
    const version = serverImageVersion(image)
    return version === undefined ? undefined : { version, from: `the server image ${image}` }
  }
  const pinned = pinnedServerVersion(config)
  return pinned === undefined ? undefined : { version: pinned, from: `versions.server ${pinned}` }
}

/** Ends the command when the server named is too old to send the worker secret. `image` is compose's override. */
export function assertServerSendsWorkerSecret(config: SupatypeProjectConfig, image = ""): void {
  const server = namedServer(config, image)
  if (server === undefined || serverAtLeast(server.version, SERVER_MIN_FOR_WORKER_SECRET)) return
  fatalError(`${server.from} cannot call this release's functions worker`, [
    `The worker refuses hooks, the log tail and the function list without a secret that servers send`,
    `from ${SERVER_MIN_FOR_WORKER_SECRET}. Remove the pin or image override, or name ${SERVER_MIN_FOR_WORKER_SECRET} or later.`,
  ])
}

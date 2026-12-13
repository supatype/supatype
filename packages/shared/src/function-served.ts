/**
 * Whether a function is on disk in the form the functions worker serves. Kept apart from
 * function-routes.ts, which is copied into the worker and must import nothing.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { FUNCTION_ENTRY_FILE } from "./function-routes.js"

/**
 * Whether the worker has a route for `name` under `root` on disk: `<name>/index.ts` or `<name>.ts`.
 * Push and a self-hosted control plane both use it, so neither refuses what the worker serves.
 */
export function isServedFunction(root: string, name: string): boolean {
  return existsSync(join(root, name, FUNCTION_ENTRY_FILE)) || existsSync(join(root, `${name}.ts`))
}

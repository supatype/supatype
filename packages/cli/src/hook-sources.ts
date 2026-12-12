/**
 * What `GET /hooks/sources` says about the handlers deployed to a Cloud environment, and the rules
 * for turning them into local files: shared by `supatype pull --deployed` (which writes them) and
 * the push guard (which compares them with the hooks a push would deploy).
 */
import { FUNCTION_ENTRY_FILE, isArrayOf, isRecordOf, isShape, isString, optional, type Guard } from "@supatype/shared"

/** One deployed handler (or function): its entry `source`, and every file of it when it has more than one. */
export interface SourceBundle {
  name: string
  source: string
  files?: Record<string, string> | undefined
}

export const isBundle: Guard<SourceBundle> = isShape({ name: isString, source: isString, files: optional(isRecordOf(isString)) })
export const isHookSources = isShape({ handlers: isArrayOf(isBundle) })

/** A hook name Cloud stores (the same rule as its hook deploy route): it becomes a ConfigMap key, `<name>.ts`. */
const STORABLE_HOOK_NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,62}$/

/** Why `name` is not a hook name Cloud can hold, or undefined when it is one. */
export function hookNameProblem(name: string): string | undefined {
  if (STORABLE_HOOK_NAME.test(name)) return undefined
  return `"${name}" is not a valid hook name: use letters, digits, "-" and "_", up to 63 characters, not starting with "-".`
}

/** True when a `/` path has a segment starting with `.`: a hidden file or folder, which a pull never writes. */
export function hasDotSegment(path: string): boolean {
  return path.split(/[\\/]/).some((segment) => segment.startsWith("."))
}

/** The files of a bundle by `/` path: its `files` as given, else its `source` as index.ts. */
export function bundleFileMap(bundle: SourceBundle): Record<string, string> {
  const files = bundle.files
  return files !== undefined && Object.keys(files).length > 0 ? files : { [FUNCTION_ENTRY_FILE]: bundle.source }
}

/** True when two bundles hold the same files with the same content. */
function sameFiles(a: SourceBundle, b: SourceBundle): boolean {
  const left = Object.entries(bundleFileMap(a))
  const right = bundleFileMap(b)
  return left.length === Object.keys(right).length && left.every(([path, content]) => right[path] === content)
}

/**
 * The names of the deployed handlers that a push of `local` would change or remove: each one with no
 * local counterpart or with other content. A handler only the local project has is a new hook, not
 * a change made elsewhere, so it is not named. `skip` is the generated adapter, which is not a hook.
 */
export function changedHookNames(deployed: readonly SourceBundle[], local: readonly SourceBundle[], skip: string): string[] {
  const mine = new Map(local.map((bundle) => [bundle.name, bundle]))
  return deployed
    .filter((bundle) => bundle.name !== skip)
    .filter((bundle) => {
      const same = mine.get(bundle.name)
      return same === undefined || !sameFiles(bundle, same)
    })
    .map((bundle) => bundle.name)
}

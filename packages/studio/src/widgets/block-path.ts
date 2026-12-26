import { useRef } from "react"

/**
 * `path` as the same array while its names do not change, so a context or a hook dependency built
 * from it does not look new on every render.
 */
export function useStablePath(path: readonly string[]): readonly string[] {
  const last = useRef(path)
  if (last.current.length !== path.length || last.current.some((name, i) => name !== path[i])) last.current = path
  return last.current
}

import { useEffect, useState } from "react"

/** Whether the event says a record of `model` was saved. */
function savedOf(event: Event, model: string): boolean {
  if (!(event instanceof CustomEvent)) return false
  const detail: unknown = event.detail
  return typeof detail === "object" && detail !== null && "model" in detail && detail.model === model
}

/**
 * How many times a record of `model` has been saved from the preview's own editor. Use it as a `key`, or as
 * an effect dependency, on whatever shows those records, so that it reads them again.
 */
export function useContentSaved(model: string): number {
  const [saves, setSaves] = useState(0)
  useEffect(() => {
    const heard = (event: Event) => {
      if (!savedOf(event, model)) return
      // Says the page reads again itself, so the preview does not reload it.
      event.preventDefault()
      setSaves((count) => count + 1)
    }
    document.addEventListener("supatype:saved", heard)
    return () => document.removeEventListener("supatype:saved", heard)
  }, [model])
  return saves
}

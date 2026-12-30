import { useRef } from "react"
import type { FieldConfig } from "../config.js"
import { isPageWrite } from "../lib/page-writes.js"

/**
 * Counts, per rich text or blocks field, the values put into the form from outside its editor (typed
 * on the page, or put back by Undo). Those editors read their value only as they mount.
 */
export function useExternalRevisions(fields: readonly FieldConfig[], values: Record<string, unknown>): Record<string, number> {
  const seen = useRef(new Map<string, unknown>())
  const counts = useRef<Record<string, number>>({})
  for (const { name, widget } of fields) {
    if ((widget !== "richtext" && widget !== "blocks") || seen.current.get(name) === values[name]) continue
    seen.current.set(name, values[name])
    if (isPageWrite(values[name])) counts.current = { ...counts.current, [name]: (counts.current[name] ?? 0) + 1 }
  }
  return counts.current
}

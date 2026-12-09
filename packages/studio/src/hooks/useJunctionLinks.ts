import { useCallback, useRef } from "react"
import type { ModelConfig } from "../config.js"
import type { RecordDraft } from "../lib/duplicate-record.js"
import { loadLinks, saveLinks, withUnsavedLinks, type LinkForms, type LinkResult } from "../lib/junction-links.js"
import { reportLinkFailures, type LinkReport, type RefusalReport } from "../lib/write-error.js"
import { useAdminClient } from "./useAdminClient.js"
import { useAdminConfig } from "./useAdminConfig.js"

/** What the edit form does with a record's many-to-many links. */
export interface JunctionLinks {
  /** Read the links the junction holds for the record. */
  load: (recordId: string) => Promise<LinkResult>
  /** The form's values as opened: `loaded`, with the links a failed create handed over put back, once. */
  opened: (loaded: Record<string, unknown>) => Record<string, unknown>
  /** Write the changed links for the saved record, reporting any that fail. */
  write: (recordId: string, forms: LinkForms) => Promise<LinkResult & { report: LinkReport | null }>
}

/**
 * The edit form's many-to-many links: reading them when a record opens, and writing the difference
 * once the record is saved. A create whose links failed opens the saved record with them in `draft`,
 * still to be saved; they are put on the form the first time it opens.
 */
export function useJunctionLinks(model: ModelConfig, draft: RecordDraft | undefined, report: RefusalReport): JunctionLinks {
  const client = useAdminClient()
  const { models } = useAdminConfig()
  const unsaved = useRef<Record<string, unknown> | null>(draft?.values ?? null)

  const load = useCallback((recordId: string) => loadLinks(client, models, model, recordId), [client, models, model])

  const opened = useCallback((loaded: Record<string, unknown>) => {
    const shown = unsaved.current === null ? loaded : withUnsavedLinks(model, loaded, unsaved.current)
    unsaved.current = null
    return shown
  }, [model])

  const write = async (recordId: string, forms: LinkForms): Promise<LinkResult & { report: LinkReport | null }> => {
    const result = await saveLinks(client, models, model, recordId, forms)
    return { ...result, report: reportLinkFailures(report, result.failures) }
  }

  return { load, opened, write }
}

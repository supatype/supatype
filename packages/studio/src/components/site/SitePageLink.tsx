import React, { useEffect, useRef } from "react"
import type { SitePanelState, SiteTarget } from "../../hooks/useSiteEditing.js"
import { useCanvasBridge } from "../../hooks/useCanvasBridge.js"
import { PageAdd } from "../../views/GalleyPage.js"
import { PageInspection } from "../PageInspection.js"
import type { RecordForm } from "../record-form.js"

/** How long the field the page's click was on stays marked in the panel. */
const MARKED_MS = 2000

/** The open record on the site's page: typing, blocks, rich text, private pictures and the block picker. */
export function SitePageLink({ panel, target, form, canWrite }: {
  panel: SitePanelState
  target: SiteTarget
  form: RecordForm
  canWrite: boolean
}): React.ReactElement {
  const { name, recordId } = target
  const bridge = useCanvasBridge({
    frame: panel.frame,
    record: { modelName: name, values: form.values, locale: { locale: form.currentLocale, defaultLocale: form.defaultLocale }, onChange: form.onChange },
    fields: form.fields,
    canWrite,
    editing: { model: name, ...(recordId !== undefined && { id: recordId }) },
  })
  return (
    <>
      {canWrite && <PageInspection bridge={bridge} form={form} />}
      <PageAdd bridge={bridge} model={{ name: target.model?.name ?? name }} form={form} canWrite={canWrite} />
    </>
  )
}

/**
 * Scrolls the panel to the field the page's click was on and marks it for a moment. The keyboard
 * stays where it is, on the page.
 */
export function useShowField(wanted: SitePanelState["wanted"]): React.RefObject<HTMLDivElement | null> {
  const within = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (wanted === null) return undefined
    const input = [...(within.current?.querySelectorAll("[id]") ?? [])].find((el) => el.id === `field-${wanted.field}`)
    if (input === undefined) return undefined
    const marks = ["ring-2", "ring-ring"]
    input.scrollIntoView?.({ block: "center" })
    input.classList.add(...marks)
    const timer = setTimeout(() => { input.classList.remove(...marks) }, MARKED_MS)
    return () => {
      clearTimeout(timer)
      input.classList.remove(...marks)
    }
  }, [wanted?.at])
  return within
}

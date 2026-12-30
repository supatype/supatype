import React, { useRef } from "react"
import type { ModelConfig } from "../config.js"
import { PageInspection } from "../components/PageInspection.js"
import type { RecordForm } from "../components/record-form.js"
import { Notice, TextLink } from "../components/ui.js"
import { useCanvasBridge, type CanvasBridge } from "../hooks/useCanvasBridge.js"
import { usePatternsFor } from "../hooks/usePatterns.js"
import { addableTypes } from "../lib/canvas-actions.js"
import { BlockPicker } from "../widgets/BlockPicker.js"

const VISUAL_EDITING_DOCS = "https://supatype.com/docs/visual-editing"

export interface GalleyPageProps {
  /** Where this record renders, resolved by the edit view. */
  previewUrl: string
  /** The model's name, under which the preview bridge and its block patterns are found. */
  model: Pick<ModelConfig, "name">
  /** False for a reader: the page is shown, nothing on it can be changed. */
  canWrite: boolean
  form: RecordForm
}

/**
 * Galley's Page mode: the site's own page in a frame, edited in place. A block selected on it is
 * handed to the sidebar's Block tab, and the plus opens Studio's picker over the frame. The form's
 * values are the one source of truth; the page paints what the form holds.
 */
export function GalleyPage({ previewUrl, model, canWrite, form }: GalleyPageProps): React.ReactElement {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const bridge = useCanvasBridge({
    frame: { ref: iframeRef, previewUrl },
    record: { modelName: model.name, values: form.values, locale: { locale: form.currentLocale, defaultLocale: form.defaultLocale }, onChange: form.onChange },
    fields: form.fields,
    canWrite,
  })
  return (
    <div data-galley-page className="flex min-h-0 flex-1 flex-col">
      {bridge.status === "missing" && <MissingBridge />}
      <iframe ref={iframeRef} src={previewUrl} className="block min-h-[24rem] w-full flex-1 border-0" title="Your page" sandbox="allow-scripts allow-same-origin" />
      {bridge.status !== "missing" && canWrite && <PageInspection bridge={bridge} form={form} />}
      <PageAdd bridge={bridge} model={model} form={form} canWrite={canWrite} />
    </div>
  )
}

/** The picker the page opens to add a block where it asked, or nothing while it has not. */
export function PageAdd({ bridge, model, form, canWrite }: {
  bridge: CanvasBridge
  model: Pick<ModelConfig, "name">
  form: RecordForm
  canWrite: boolean
}): React.ReactElement | null {
  const patternsFor = usePatternsFor(model.name)
  const { pendingAdd } = bridge
  const adding = form.fields.find((f) => f.name === pendingAdd?.field)
  if (adding === undefined || pendingAdd === null) return null
  const addTypes = addableTypes({ fields: form.fields, values: form.values, locale: form.currentLocale, canWrite }, pendingAdd)
  return (
    <BlockPicker
      blockTypes={addTypes}
      patterns={{ available: patternsFor(adding.name, addTypes), onPick: bridge.pickPattern }}
      {...(pendingAdd.anchor !== undefined && { anchor: pendingAdd.anchor })}
      onPick={bridge.pickBlock}
      onClose={bridge.cancelAdd}
    />
  )
}

/** The one line a page without the bridge gets: what is missing, where it is explained, and what still works. */
function MissingBridge(): React.ReactElement {
  return (
    <Notice>
      This page does not answer Studio, so it cannot be edited in place. Switch to Blocks to edit, or add the visual
      editor (see <TextLink href={VISUAL_EDITING_DOCS} target="_blank" rel="noopener noreferrer">Visual editing</TextLink>)
      and allow Studio in the page&apos;s <code>frame-ancestors</code> header.
    </Notice>
  )
}

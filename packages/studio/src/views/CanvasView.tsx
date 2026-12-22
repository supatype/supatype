import React, { useRef } from "react"
import type { FieldConfig, ModelConfig } from "../config.js"
import { EditFormFieldList, type EditFormFieldListProps } from "../components/EditFormFieldList.js"
import { Button, Card, Notice, TextLink } from "../components/ui.js"
import { useCanvasBridge, type CanvasBridge } from "../hooks/useCanvasBridge.js"
import { usePatternsFor } from "../hooks/usePatterns.js"
import { blocksFieldsOf, blocksIn } from "../lib/canvas-actions.js"
import { BlockPicker } from "../widgets/BlockPicker.js"
import { BlockFields, blockTypesOf, useBlockEditor } from "../widgets/BlocksWidget.js"

const VISUAL_EDITING_DOCS = "https://supatype.com/docs/visual-editing.html"

/** The form's own fields, values and change handler, handed over so the canvas edits the same record. */
type CanvasForm = Omit<EditFormFieldListProps, "fields"> & { fields: FieldConfig[] }

export interface CanvasViewProps {
  /** Where this record renders, resolved by the edit view. */
  previewUrl: string
  model: ModelConfig
  /** False for a reader: the page is shown, nothing on it can be changed. */
  canWrite: boolean
  form: CanvasForm
}

/**
 * The record editor as a page and a side panel: the page itself in a frame, and beside it the
 * fields of the block selected on it, or the record's other fields with nothing selected. Layout
 * only. The form's values are the one source of truth; the page paints what the form holds.
 */
export function CanvasView({ previewUrl, model, canWrite, form }: CanvasViewProps): React.ReactElement {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const blocksFields = blocksFieldsOf(form.fields)
  const bridge = useCanvasBridge({
    frame: { ref: iframeRef, previewUrl },
    record: { modelName: model.name, values: form.values, locale: { locale: form.currentLocale, defaultLocale: form.defaultLocale }, onChange: form.onChange },
    fields: blocksFields,
    canWrite,
  })
  const adding = blocksFields.find((f) => f.name === bridge.pendingAdd?.field)
  const patternsFor = usePatternsFor(model.name)
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Card className="overflow-hidden">
        <iframe ref={iframeRef} src={previewUrl} className="block h-[70vh] w-full border-0" title="Page canvas" sandbox="allow-scripts allow-same-origin" />
      </Card>
      <CanvasPanel bridge={bridge} form={form} blocksFields={blocksFields} readOnly={!canWrite} />
      {adding !== undefined && (
        <BlockPicker
          blockTypes={blockTypesOf(adding.options)}
          patterns={{ available: patternsFor(adding.name, blockTypesOf(adding.options)), onPick: bridge.pickPattern }}
          onPick={bridge.pickBlock}
          onClose={bridge.cancelAdd}
        />
      )}
    </div>
  )
}

/** What the side panel shows: a block's fields, the record's other fields, or (no bridge, or a reader) every field. */
function CanvasPanel({ bridge, form, blocksFields, readOnly }: {
  bridge: CanvasBridge
  form: CanvasForm
  blocksFields: FieldConfig[]
  readOnly: boolean
}): React.ReactElement {
  const selected = blocksFields.find((f) => f.name === bridge.selection?.field)
  const bridged = bridge.status !== "missing" && !readOnly
  const others = form.fields.filter((f) => !blocksFields.includes(f))
  return (
    <Card className="p-3" role="region" aria-label="Canvas panel">
      {bridge.status === "missing" && <MissingBridge />}
      {bridged && selected !== undefined && bridge.selection !== null ? (
        <SelectedBlock field={selected} index={bridge.selection.index} form={form} onBack={() => { bridge.select(null) }} />
      ) : (
        <>
          {bridged && <EmptyLocaleHints form={form} fields={blocksFields} />}
          <EditFormFieldList {...form} fields={bridged ? others : form.fields} />
        </>
      )}
    </Card>
  )
}

/** The one line a page without the bridge gets: what is missing, where it is explained, and the header that blocks framing. */
function MissingBridge(): React.ReactElement {
  return (
    <div className="mb-3">
      <Notice>
        This page does not answer Studio, so blocks cannot be picked on it. Add the visual editor (see{" "}
        <TextLink href={VISUAL_EDITING_DOCS} target="_blank" rel="noopener noreferrer">Visual editing</TextLink>) and allow Studio in the
        page&apos;s <code>frame-ancestors</code> header.
      </Notice>
    </div>
  )
}

/** For a language with its own block array that is still empty: the copy action WP2 will bring, shown but off. */
function EmptyLocaleHints({ form, fields }: { form: CanvasForm; fields: FieldConfig[] }): React.ReactElement | null {
  const empty = fields.filter(
    (f) => f.localized && form.currentLocale !== form.defaultLocale && blocksIn(form.values, f, form.currentLocale).length === 0,
  )
  if (empty.length === 0) return null
  return (
    <div className="mb-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>No blocks in this language yet.</span>
      <Button type="button" size="xs" disabled title="Coming soon">Copy from default language</Button>
    </div>
  )
}

/** The fields of the block selected on the page, edited in the language being edited. */
function SelectedBlock({ field, index, form, onBack }: {
  field: FieldConfig
  index: number
  form: CanvasForm
  onBack: () => void
}): React.ReactElement {
  const editor = useBlockEditor({
    config: field,
    value: form.values[field.name],
    onChange: (value) => { form.onChange(field.name, value) },
    readOnly: field.readOnly === true,
    currentLocale: form.currentLocale,
    defaultLocale: form.defaultLocale,
  })
  const block = editor.blocks[index]
  const label = editor.blockTypes.find((bt) => bt.name === block?.type)?.label ?? block?.type ?? ""
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{label}</h3>
        <TextLink onClick={onBack}>Record fields</TextLink>
      </div>
      <BlockFields
        index={index}
        editor={editor}
        field={{ readOnly: field.readOnly === true, currentLocale: form.currentLocale, defaultLocale: form.defaultLocale }}
      />
    </div>
  )
}

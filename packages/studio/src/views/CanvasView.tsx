import React, { useRef } from "react"
import type { BlockPath } from "@supatype/client/bindings"
import type { FieldConfig, ModelConfig } from "../config.js"
import { EditFormFieldList, type EditFormFieldListProps } from "../components/EditFormFieldList.js"
import { Badge, Card, Notice, TextLink } from "../components/ui.js"
import { useCanvasBridge, type CanvasBridge } from "../hooks/useCanvasBridge.js"
import { usePatternsFor } from "../hooks/usePatterns.js"
import { CopyDefaultLocale } from "../components/CopyDefaultLocale.js"
import { listBinding } from "../lib/block-tree.js"
import { addableTypes, blocksFieldsOf } from "../lib/canvas-actions.js"
import { changedFieldNames } from "../lib/copy-default-locale.js"
import { BlockPicker } from "../widgets/BlockPicker.js"
import { BlockFields, useBlockEditor } from "../widgets/BlocksWidget.js"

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
  const addTypes = adding === undefined || bridge.pendingAdd === null
    ? []
    : addableTypes({ fields: blocksFields, values: form.values, locale: form.currentLocale, canWrite }, bridge.pendingAdd)
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Card className="overflow-hidden">
        <iframe ref={iframeRef} src={previewUrl} className="block h-[70vh] w-full border-0" title="Page canvas" sandbox="allow-scripts allow-same-origin" />
      </Card>
      <CanvasPanel bridge={bridge} form={form} blocksFields={blocksFields} readOnly={!canWrite} />
      {adding !== undefined && (
        <BlockPicker
          blockTypes={addTypes}
          patterns={{ available: patternsFor(adding.name, addTypes), onPick: bridge.pickPattern }}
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
        <SelectedBlock field={selected} path={bridge.selection.path} form={form} onBack={() => { bridge.select(null) }} />
      ) : (
        <>
          {bridged && <CopyRecord form={form} />}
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

/** The record's localised fields, copied from the default language in one step; absent when there is nothing to copy. */
function CopyRecord({ form }: { form: CanvasForm }): React.ReactElement {
  const onCopy = (data: Record<string, unknown>): void => {
    for (const name of changedFieldNames(form.values, data)) form.onChange(name, data[name])
  }
  return (
    <div className="mb-3 flex justify-end">
      <CopyDefaultLocale what="this record" target={{ fields: form.fields, data: form.values, onCopy }} />
    </div>
  )
}

/** The fields of the block selected on the page (at any depth), edited in the language being edited. */
function SelectedBlock({ field, path, form, onBack }: {
  field: FieldConfig
  path: BlockPath
  form: CanvasForm
  onBack: () => void
}): React.ReactElement | null {
  const binding = listBinding(field, form.values[field.name], path, form.currentLocale)
  if (binding === null) return null
  return <SelectedBlockFields binding={{ ...binding, field, path }} form={form} onBack={onBack} />
}

function SelectedBlockFields({ binding, form, onBack }: {
  binding: NonNullable<ReturnType<typeof listBinding>> & { field: FieldConfig; path: BlockPath }
  form: CanvasForm
  onBack: () => void
}): React.ReactElement {
  const { field, path } = binding
  const index = path[path.length - 1]?.index ?? 0
  const editor = useBlockEditor({
    config: binding.config,
    value: binding.value,
    onChange: (value) => { form.onChange(field.name, binding.set(value)) },
    readOnly: field.readOnly === true,
    currentLocale: form.currentLocale,
    defaultLocale: form.defaultLocale,
  }, path.length)
  const block = editor.blocks[index]
  const label = editor.blockTypes.find((bt) => bt.name === block?.type)?.label ?? block?.type ?? ""
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{label}</h3>
        {path.length > 1 && <Badge variant="outline" className="font-normal">Level {path.length}</Badge>}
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

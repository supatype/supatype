import React, { useEffect, useRef } from "react"
import { isNodeStep, lastIndex, type BlockPath } from "@supatype/client/bindings"
import type { FieldConfig, ModelConfig } from "../config.js"
import { EditFormFieldList, type EditFormFieldListProps } from "../components/EditFormFieldList.js"
import { useBlockInspector } from "../components/block-inspector.js"
import { Card, Notice, TextLink } from "../components/ui.js"
import { useCanvasBridge, type CanvasBridge } from "../hooks/useCanvasBridge.js"
import { usePatternsFor } from "../hooks/usePatterns.js"
import { CopyDefaultLocale } from "../components/CopyDefaultLocale.js"
import { blockEntriesOf, blockTypeNamed } from "../lib/block-ops.js"
import { listBinding, type ListBinding } from "../lib/block-tree.js"
import { addableTypes, blocksFieldsOf } from "../lib/canvas-actions.js"
import { locateBlock } from "../lib/canvas-input.js"
import { getLocalizedEditValue } from "../lib/localized-field.js"
import { isPageWrite } from "../lib/page-writes.js"
import { BlockPicker } from "../widgets/BlockPicker.js"
import { BlockFields, blockTypesOf, useBlockEditor } from "../widgets/BlocksWidget.js"
import { useBlockFieldsRenderer } from "../widgets/rich-text-blocks.js"

const VISUAL_EDITING_DOCS = "https://supatype.com/docs/visual-editing.html"

/** The form's own fields, values and change handler, handed over so the canvas edits the same record. */
export type CanvasForm = Omit<EditFormFieldListProps, "fields"> & { fields: FieldConfig[] }

export interface CanvasViewProps {
  /** Where this record renders, resolved by the edit view. */
  previewUrl: string
  model: ModelConfig
  /** False for a reader: the page is shown, nothing on it can be changed. */
  canWrite: boolean
  form: CanvasForm
}

/**
 * The record editor as a page: the page itself in a frame filling the main column. The block
 * selected on it is handed to the record sidebar's Block tab, which draws its fields. Layout only.
 * The form's values are the one source of truth; the page paints what the form holds.
 */
export function CanvasView({ previewUrl, model, canWrite, form }: CanvasViewProps): React.ReactElement {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const blocksFields = blocksFieldsOf(form.fields)
  const bridge = useCanvasBridge({
    frame: { ref: iframeRef, previewUrl },
    record: { modelName: model.name, values: form.values, locale: { locale: form.currentLocale, defaultLocale: form.defaultLocale }, onChange: form.onChange },
    fields: form.fields,
    canWrite,
  })
  const bridged = bridge.status !== "missing" && canWrite
  return (
    <div className="grid gap-4">
      {bridge.status === "missing" && <MissingBridge />}
      <Card className="overflow-hidden">
        <iframe ref={iframeRef} src={previewUrl} className="block h-[70vh] w-full border-0" title="Page canvas" sandbox="allow-scripts allow-same-origin" />
      </Card>
      {bridged ? <CanvasInspection bridge={bridge} form={form} /> : <PageBlockFields form={form} blocksFields={blocksFields} />}
      <CanvasAdd bridge={bridge} model={model} form={form} canWrite={canWrite} />
    </div>
  )
}

/** The blocks fields drawn in place, for a page that cannot be picked on (no bridge) or a reader. */
function PageBlockFields({ form, blocksFields }: { form: CanvasForm; blocksFields: FieldConfig[] }): React.ReactElement | null {
  if (blocksFields.length === 0) return null
  return (
    <Card className="p-3">
      <EditFormFieldList {...form} fields={blocksFields} />
    </Card>
  )
}

/** The picker the page opens to add a block where it asked, or nothing while it has not. */
function CanvasAdd({ bridge, model, form, canWrite }: {
  bridge: CanvasBridge
  model: ModelConfig
  form: CanvasForm
  canWrite: boolean
}): React.ReactElement | null {
  const adding = form.fields.find((f) => f.name === bridge.pendingAdd?.field)
  const patternsFor = usePatternsFor(model.name)
  if (adding === undefined || bridge.pendingAdd === null) return null
  const addTypes = addableTypes({ fields: form.fields, values: form.values, locale: form.currentLocale, canWrite }, bridge.pendingAdd)
  return (
    <BlockPicker
      blockTypes={addTypes}
      patterns={{ available: patternsFor(adding.name, addTypes), onPick: bridge.pickPattern }}
      {...(bridge.pendingAdd.anchor !== undefined && { anchor: bridge.pendingAdd.anchor })}
      onPick={bridge.pickBlock}
      onClose={bridge.cancelAdd}
    />
  )
}

/** The one line a page without the bridge gets: what is missing, where it is explained, and the header that blocks framing. */
function MissingBridge(): React.ReactElement {
  return (
    <Notice>
      This page does not answer Studio, so blocks cannot be picked on it. Add the visual editor (see{" "}
      <TextLink href={VISUAL_EDITING_DOCS} target="_blank" rel="noopener noreferrer">Visual editing</TextLink>) and allow Studio in the
      page&apos;s <code>frame-ancestors</code> header.
    </Notice>
  )
}

/** Counts the rich text values the page has written into the form, to remount the editors that must show them. */
function usePageRevision(form: CanvasForm): number {
  const seen = useRef(new Map<string, unknown>())
  const revision = useRef(0)
  for (const { name } of form.fields.filter((f) => f.widget === "richtext")) {
    const value = form.values[name]
    if (seen.current.get(name) === value) continue
    seen.current.set(name, value)
    if (isPageWrite(value)) revision.current += 1
  }
  return revision.current
}

/**
 * The record's own fields for the sidebar's Record tab while editing on the canvas: everything
 * but the blocks fields, which are edited on the page, and the copy-from-default-language control.
 */
export function CanvasRecordFields({ form, canWrite }: { form: CanvasForm; canWrite: boolean }): React.ReactElement {
  const blocksFields = blocksFieldsOf(form.fields)
  const revision = usePageRevision(form)
  return (
    <div className="st-edit-sidebar-section">
      {canWrite && (
        <div className="mb-3 flex justify-end">
          <CopyDefaultLocale what="this record" target={{ fields: form.fields, data: form.values, onChange: form.onChange }} />
        </div>
      )}
      <EditFormFieldList key={revision} {...form} fields={form.fields.filter((f) => !blocksFields.includes(f))} />
    </div>
  )
}

/** What the sidebar needs to know about the block selected on the page, read from the form. */
interface PageBlock {
  field: FieldConfig
  path: BlockPath
  id: string
  label: string
  icon: string | undefined
}

/** The selected block's type, or null when nothing is selected or its list has gone from the form. */
function selectedPageBlock(bridge: CanvasBridge, form: CanvasForm): PageBlock | null {
  const field = form.fields.find((f) => f.name === bridge.selection?.field)
  if (field === undefined || bridge.selection === null) return null
  const { path } = bridge.selection
  if (path.some(isNodeStep)) return selectedNodeBlock(field, path, form)
  const binding = listBinding(field, form.values[field.name], path, form.currentLocale)
  if (binding === null) return null
  const block = blockEntriesOf(getLocalizedEditValue(binding.value, binding.config.localized, form.currentLocale))[lastIndex(path)]
  const type = blockTypeNamed(blockTypesOf(binding.config.options), block?.type)
  return { field, path, id: `${field.name}:${JSON.stringify(path)}`, label: type?.label ?? block?.type ?? "", icon: type?.icon }
}

/** The type of the block node selected in a rich text document, or null when the node has gone from the form. */
function selectedNodeBlock(field: FieldConfig, path: BlockPath, form: CanvasForm): PageBlock | null {
  const located = locateBlock({ fields: form.fields, values: form.values, locale: form.currentLocale }, field, path)
  if (located === null) return null
  const type = blockTypeNamed(located.blockTypes, located.entry.type)
  return { field, path, id: `${field.name}:${JSON.stringify(path)}`, label: type?.label ?? located.entry.type, icon: type?.icon }
}

/**
 * Offers the block selected on the page to the record sidebar, and withdraws it when the page
 * deselects it. Draws nothing itself. The fields read the form as of the latest render, so the
 * sidebar shows the block's current values without being offered again on every keystroke.
 */
function CanvasInspection({ bridge, form }: { bridge: CanvasBridge; form: CanvasForm }): null {
  const { inspect } = useBlockInspector()
  const latest = useRef({ form, select: bridge.select })
  latest.current = { form, select: bridge.select }
  const block = selectedPageBlock(bridge, form)
  const id = block?.id
  const label = block?.label
  const icon = block?.icon
  useEffect(() => {
    if (block === null || id === undefined || label === undefined) return undefined
    inspect({
      id,
      label,
      ...(icon !== undefined && { icon }),
      depth: block.path.length,
      fields: () => <SelectedBlockFields field={block.field} path={block.path} latest={latest} />,
      onClose: () => { latest.current.select(null) },
    })
    return () => { inspect(null) }
    // The block is rebuilt from the same selection on every render; its identity is its id.
  }, [id, label, icon])
  return null
}

/** The fields of the block selected on the page (at any depth), edited in the language being edited. */
function SelectedBlockFields({ field, path, latest }: {
  field: FieldConfig
  path: BlockPath
  latest: { current: { form: CanvasForm } }
}): React.ReactElement | null {
  const { form } = latest.current
  if (path.some(isNodeStep)) return <NodeBlockFields field={field} path={path} form={form} />
  const binding = listBinding(field, form.values[field.name], path, form.currentLocale)
  if (binding === null) return null
  return <BoundBlockFields field={field} path={path} binding={binding} form={form} />
}

function BoundBlockFields({ field, path, binding, form }: {
  field: FieldConfig
  path: BlockPath
  binding: ListBinding
  form: CanvasForm
}): React.ReactElement {
  const editor = useBlockEditor({
    config: binding.config,
    value: binding.value,
    onChange: (value) => { form.onChange(field.name, binding.set(value)) },
    readOnly: field.readOnly === true,
    currentLocale: form.currentLocale,
    defaultLocale: form.defaultLocale,
  }, path.length)
  return (
    <BlockFields
      index={lastIndex(path)}
      editor={editor}
      field={{ readOnly: field.readOnly === true, currentLocale: form.currentLocale, defaultLocale: form.defaultLocale }}
    />
  )
}

/** The fields of a block node selected in a rich text document: its block type's form, written back into the document. */
function NodeBlockFields({ field, path, form }: { field: FieldConfig; path: BlockPath; form: CanvasForm }): React.ReactElement | null {
  const located = locateBlock({ fields: form.fields, values: form.values, locale: form.currentLocale }, field, path)
  const render = useBlockFieldsRenderer(located?.blockTypes ?? [], {
    readOnly: field.readOnly === true,
    currentLocale: form.currentLocale,
    defaultLocale: form.defaultLocale,
    depth: path.length,
    path: [field.label],
  })
  if (located === null) return null
  return <>{render(located.entry, (next) => { form.onChange(field.name, located.replace({ ...next })) })}</>
}

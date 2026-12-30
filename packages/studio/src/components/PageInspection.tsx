import React, { useEffect, useRef } from "react"
import { isNodeStep, lastIndex, type BlockPath } from "@supatype/client/bindings"
import type { FieldConfig } from "../config.js"
import type { CanvasBridge } from "../hooks/useCanvasBridge.js"
import { blockEntriesOf, blockTypeNamed } from "../lib/block-ops.js"
import { listBinding, type ListBinding } from "../lib/block-tree.js"
import { locateBlock } from "../lib/canvas-input.js"
import { getLocalizedEditValue } from "../lib/localized-field.js"
import { isPageWrite } from "../lib/page-writes.js"
import { BlockFields, blockTypesOf, useBlockEditor } from "../widgets/BlocksWidget.js"
import { useBlockFieldsRenderer } from "../widgets/rich-text-blocks.js"
import { useBlockInspector } from "./block-inspector.js"
import type { RecordForm } from "./record-form.js"

/** Counts the values the page has written into one field, to remount the editors that must show them. */
function usePageRevision(value: unknown): number {
  const seen = useRef<unknown>(undefined)
  const revision = useRef(0)
  if (seen.current !== value) {
    seen.current = value
    if (isPageWrite(value)) revision.current += 1
  }
  return revision.current
}

/** What the sidebar needs to know about the block selected on the page, read from the form. */
interface PageBlock {
  field: FieldConfig
  path: BlockPath
  id: string
  /** The block type's name. */
  type: string
  label: string
  icon: string | undefined
}

/** The names of the blocks `block` sits in, ending with its own: what the breadcrumb and the sidebar show. */
function pathNames(block: PageBlock, form: RecordForm): string[] {
  const above = block.path.slice(0, -1).map((_, depth) => blockAt(block.field, block.path.slice(0, depth + 1), form)?.label ?? "")
  return [block.field.label, ...above, block.label]
}

/** The selected block's type, or null when nothing is selected or its list has gone from the form. */
function selectedPageBlock(bridge: CanvasBridge, form: RecordForm): PageBlock | null {
  const field = form.fields.find((f) => f.name === bridge.selection?.field)
  if (field === undefined || bridge.selection === null) return null
  return blockAt(field, bridge.selection.path, form)
}

/** The type of the block at `path` in `field`, or null when the form has none there. */
function blockAt(field: FieldConfig, path: BlockPath, form: RecordForm): PageBlock | null {
  if (path.some(isNodeStep)) return selectedNodeBlock(field, path, form)
  const binding = listBinding(field, form.values[field.name], path, form.currentLocale)
  if (binding === null) return null
  const block = blockEntriesOf(getLocalizedEditValue(binding.value, binding.config.localized, form.currentLocale))[lastIndex(path)]
  const type = blockTypeNamed(blockTypesOf(binding.config.options), block?.type)
  return { field, path, id: `${field.name}:${JSON.stringify(path)}`, type: block?.type ?? "", label: type?.label ?? block?.type ?? "", icon: type?.icon }
}

/** The type of the block node selected in a rich text document, or null when the node has gone from the form. */
function selectedNodeBlock(field: FieldConfig, path: BlockPath, form: RecordForm): PageBlock | null {
  const located = locateBlock({ fields: form.fields, values: form.values, locale: form.currentLocale }, field, path)
  if (located === null) return null
  const type = blockTypeNamed(located.blockTypes, located.entry.type)
  return { field, path, id: `${field.name}:${JSON.stringify(path)}`, type: located.entry.type, label: type?.label ?? located.entry.type, icon: type?.icon }
}

/**
 * Offers the block selected on the page to the record sidebar, and withdraws it when the page
 * deselects it. Draws nothing itself. The fields read the form as of the latest render, so the
 * sidebar shows the block's current values without being offered again on every keystroke.
 */
export function PageInspection({ bridge, form }: { bridge: CanvasBridge; form: RecordForm }): null {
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
      path: pathNames(block, latest.current.form),
      source: { field: block.field.name, type: block.type },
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
  latest: { current: { form: RecordForm } }
}): React.ReactElement | null {
  const { form } = latest.current
  // Its rich text editors read their value only when they mount, so what the page types remounts them.
  const revision = usePageRevision(form.values[field.name])
  if (path.some(isNodeStep)) return <NodeBlockFields key={revision} field={field} path={path} form={form} />
  const binding = listBinding(field, form.values[field.name], path, form.currentLocale)
  if (binding === null) return null
  return <BoundBlockFields key={revision} field={field} path={path} binding={binding} form={form} />
}

function BoundBlockFields({ field, path, binding, form }: {
  field: FieldConfig
  path: BlockPath
  binding: ListBinding
  form: RecordForm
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
function NodeBlockFields({ field, path, form }: { field: FieldConfig; path: BlockPath; form: RecordForm }): React.ReactElement | null {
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

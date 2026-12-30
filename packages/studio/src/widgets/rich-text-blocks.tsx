import React, { useCallback, useMemo, useRef } from "react"
import type { BlockEntry, OnSelectBlock, RenderBlock, RenderBlockFields } from "@supatype/editor"
import type { BlockTypeConfig, FieldConfig } from "../config.js"
import { blockTypeNamed } from "../lib/block-ops.js"
import { useBlockInspector, useHasBlockInspector } from "../components/block-inspector.js"
import { BlockFieldList, blockWithField } from "./BlockFieldList.js"
import { BlockBody } from "./BlockBody.js"
import { BlockDepthContext, BlockPathContext, ParentSelectedContext, useRecordField } from "./block-depth.js"

/** Where a rich text field's blocks are edited: its read-only flag, its languages and the level of blocks they sit at. */
export interface RichTextBlockContext {
  readOnly: boolean
  /** How the field is framed: a block in a `document` is drawn on the page's type scale. */
  variant?: "default" | "meta" | "document"
  currentLocale: string
  defaultLocale: string
  depth: number
  /** What the field sits in, outermost first, ending with the field's own label. */
  path: readonly string[]
}

/**
 * How one of the block's fields is written back: as the whole next entry, with a localised field set
 * for the current locale. In a document that is itself one locale's, the engine marks the block fields
 * `localized: false`, so they are plain values (D4).
 */
function fieldWriter(blockType: BlockTypeConfig, block: BlockEntry, locale: string, onChange: (next: BlockEntry) => void): (name: string, value: unknown) => void {
  const configOf = (name: string): FieldConfig | undefined => blockType.fields.find((f) => f.name === name)
  return (name: string, value: unknown): void => { onChange(blockWithField(block, { name, config: configOf(name), locale }, value)) }
}

/**
 * The form of every field of a block: in the sidebar when there is one, in the popover when there is not.
 * With `inPlace` the blocks are drawn as they read, so the form lists their settings only.
 */
export function useBlockFieldsRenderer(blockTypes: readonly BlockTypeConfig[], context: RichTextBlockContext, inPlace = false): RenderBlockFields {
  const { readOnly, currentLocale, defaultLocale, depth } = context
  return useCallback((block, onChange) => {
    const blockType = blockTypeNamed(blockTypes, block.type)
    if (blockType === undefined) return null
    return (
      <BlockDepthContext.Provider value={depth}>
        <BlockFieldList block={block} blockType={blockType} field={{ readOnly, currentLocale, defaultLocale }} inPlace={inPlace} onField={fieldWriter(blockType, block, currentLocale, onChange)} />
      </BlockDepthContext.Provider>
    )
  }, [blockTypes, readOnly, currentLocale, defaultLocale, depth, inPlace])
}

/** A block in the document drawn as it will read, with its text fields typed into in place, as a blocks field draws it. */
export function useBlockBodyRenderer(blockTypes: readonly BlockTypeConfig[], context: RichTextBlockContext): RenderBlock {
  const { readOnly, currentLocale, defaultLocale, depth, variant, path } = context
  return useCallback(({ block, selected, editable, onChange }) => {
    const blockType = blockTypeNamed(blockTypes, block.type)
    if (blockType === undefined) return null
    return (
      <BlockDepthContext.Provider value={depth}>
        <ParentSelectedContext.Provider value={selected}>
          <BlockPathContext.Provider value={[...path, blockType.label]}>
          <BlockBody source={{ blockType, block }} field={{ readOnly: readOnly || !editable, currentLocale, defaultLocale, ...(variant !== undefined && { variant }) }} onField={fieldWriter(blockType, block, currentLocale, onChange)} />
          </BlockPathContext.Provider>
        </ParentSelectedContext.Provider>
      </BlockDepthContext.Provider>
    )
  }, [blockTypes, readOnly, currentLocale, defaultLocale, depth, variant, path])
}

/**
 * Shows the block selected in the document in the record sidebar, and lets go of it when the
 * selection leaves. Only the block this field put there is cleared, so another field's stays.
 */
export function useInspectSelectedBlock(field: string, blockTypes: readonly BlockTypeConfig[], context: RichTextBlockContext & { renderFields: RenderBlockFields }): OnSelectBlock {
  const { inspect } = useBlockInspector()
  const ours = useRef<string | null>(null)
  const { depth, renderFields, path } = context
  const recordField = useRecordField(field)
  return useCallback((selected) => {
    if (selected === null) {
      if (ours.current !== null) inspect(null)
      ours.current = null
      return
    }
    const blockType = blockTypeNamed(blockTypes, selected.block.type)
    const id = `${field}:${selected.key}`
    ours.current = id
    inspect({
      id,
      label: blockType?.label ?? selected.block.type,
      ...(blockType?.icon !== undefined && { icon: blockType.icon }),
      ...(blockType?.description !== undefined && { description: blockType.description }),
      path: [...path, blockType?.label ?? selected.block.type],
      depth,
      source: { field: recordField, type: selected.block.type },
      fields: () => renderFields(selected.block, selected.onChange),
      onClose: () => { ours.current = null },
    })
  }, [field, recordField, blockTypes, depth, renderFields, inspect, path])
}

/**
 * The block props a rich text field hands the editor. With a record sidebar, blocks are drawn as they
 * read and their fields open in the sidebar. Without one, they stay summary cards with a fields popover.
 */
export function useRichTextBlocks(field: string, blockTypes: readonly BlockTypeConfig[], context: RichTextBlockContext): {
  renderBlockFields: RenderBlockFields
  renderBlock?: RenderBlock
  onSelectBlock?: OnSelectBlock
} {
  const hasSidebar = useHasBlockInspector()
  const renderBlockFields = useBlockFieldsRenderer(blockTypes, context, hasSidebar)
  const renderBlock = useBlockBodyRenderer(blockTypes, context)
  const onSelectBlock = useInspectSelectedBlock(field, blockTypes, { ...context, renderFields: renderBlockFields })
  return useMemo(
    () => (hasSidebar ? { renderBlockFields, renderBlock, onSelectBlock } : { renderBlockFields }),
    [hasSidebar, renderBlockFields, renderBlock, onSelectBlock],
  )
}

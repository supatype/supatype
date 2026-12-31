import React, { useContext, useState } from "react"
import type { WidgetProps } from "./FieldWidget.js"
import type { BlockTypeConfig, FieldConfig, PatternConfig } from "../config.js"
import { getLocalizedEditValue, setLocalizedFieldValue } from "../lib/localized-field.js"
import { isJsonObject } from "../lib/json.js"
import { blockEntriesOf, blockTypeNamed, droppedBlocks, droppedIndex, duplicatedBlocks, insertedBlock, insertedBlocks, movedBlocks, removedBlock, type BlockEntry } from "../lib/block-ops.js"
import { seedPattern } from "../lib/block-patterns.js"
import { usePatternsFor } from "../hooks/usePatterns.js"
import { BlockDepthContext, RecordFieldContext } from "./block-depth.js"
import type { BlockPreviewHint } from "../lib/block-preview.js"
import { mapEngineFields } from "../lib/normalize-admin-config.js"
import { BlockFieldList, blockWithField } from "./BlockFieldList.js"
import { CopyDefaultLocale } from "../components/CopyDefaultLocale.js"
import { BlockFrame } from "./BlockFrame.js"
import { BlockAppender, BlockInserter } from "./BlockInserters.js"
import { useBlockList } from "./block-list.js"

export { LevelBadge } from "./BlockFrame.js"

/** The hint on a block type: the field names it shows, each only when it is a non-empty string. */
function previewHintOf(raw: unknown): BlockPreviewHint | undefined {
  if (!isJsonObject(raw)) return undefined
  const hint: BlockPreviewHint = {}
  for (const key of ["title", "subtitle", "media"] as const) {
    const name = raw[key]
    if (typeof name === "string" && name !== "") hint[key] = name
  }
  return Object.keys(hint).length > 0 ? hint : undefined
}

/** The block types the engine lists under `options.blockTypes`, their fields read like any model's. */
export function blockTypesOf(options: Record<string, unknown> | undefined): BlockTypeConfig[] {
  const raw = options?.["blockTypes"]
  if (!Array.isArray(raw)) return []
  return raw.filter(isJsonObject).map((bt) => {
    const name = String(bt["name"] ?? "")
    const icon = bt["icon"]
    const description = bt["description"]
    const preview = previewHintOf(bt["preview"])
    return {
      name,
      label: typeof bt["label"] === "string" ? bt["label"] : name,
      ...(typeof icon === "string" && { icon }),
      ...(typeof description === "string" && description !== "" && { description }),
      ...(preview !== undefined && { preview }),
      fields: mapEngineFields(bt["fields"]),
    }
  })
}

/**
 * "3 blocks (at most 20)". An item count has no native input attribute to lean on, so the bound has
 * to be visible or the author only learns about it when the save is refused. Null with no bound.
 */
function blockCountText(validation: FieldConfig["validation"], count: number): string | null {
  const { minItems, maxItems } = validation ?? {}
  if (minItems === undefined && maxItems === undefined) return null
  const bound = [
    minItems !== undefined ? `at least ${minItems}` : null,
    maxItems !== undefined ? `at most ${maxItems}` : null,
  ].filter(Boolean).join(", ")
  return `${count} block${count === 1 ? "" : "s"} (${bound})`
}

/** The field's blocks in this locale, which one is open, and every edit, each handed to the form. */
export interface BlockEditor {
  blocks: BlockEntry[]
  blockTypes: BlockTypeConfig[]
  /** How many levels deep this list is: 1 for a top-level blocks field. */
  depth: number
  /** The patterns this field is offered, as the project declared them. */
  patterns: PatternConfig[]
  expandedIndex: number | null
  setExpandedIndex: (index: number | null) => void
  /** Adds an empty block of `typeName` so it sits at index `at`, and selects it. */
  insert: (typeName: string, at: number) => void
  /** Adds a pattern's blocks from index `at`, seeded for the default language, and selects the first. */
  insertPattern: (pattern: PatternConfig, at: number) => void
  /** Adds an empty block of `typeName` at the end. */
  add: (typeName: string) => void
  /** Adds a pattern's blocks at the end, seeded for the default language. */
  addPattern: (pattern: PatternConfig) => void
  /** Drops the block at `from` into gap `slot` (0 is above the first block), and keeps it selected. */
  relocate: (from: number, slot: number) => void
  remove: (index: number) => void
  /** Replaces the fields of the block at `index` in one write. */
  setData: (index: number, data: Record<string, unknown>) => void
  update: (index: number, fieldName: string, fieldValue: unknown) => void
  move: (index: number, direction: -1 | 1) => void
  duplicate: (index: number) => void
}

/** What the edit operations read and write: the blocks, how a change reaches the form, and which block is open. */
interface EditState {
  blocks: BlockEntry[]
  blockTypes: BlockTypeConfig[]
  expandedIndex: number | null
  setExpandedIndex: (index: number | null) => void
  commit: (next: BlockEntry[]) => void
  currentLocale: string
  defaultLocale: string
}

/** The operations that add, move or copy blocks; each leaves the affected block open. */
function placementOps(state: EditState): Pick<BlockEditor, "insert" | "insertPattern" | "add" | "addPattern" | "relocate" | "move" | "duplicate"> {
  const { blocks, blockTypes, commit, setExpandedIndex, defaultLocale } = state
  /** Commits `next` when there is one, then opens the block at `open`. */
  const commitOpening = (next: BlockEntry[] | null, open: number): void => {
    if (next === null) return
    commit(next)
    setExpandedIndex(open)
  }
  const insert = (typeName: string, at: number): void => { commitOpening(insertedBlock(blocks, typeName, at), Math.min(at, blocks.length)) }
  const insertPattern = (pattern: PatternConfig, at: number): void => {
    commitOpening(insertedBlocks(blocks, seedPattern(pattern, blockTypes, defaultLocale), at), Math.min(at, blocks.length))
  }
  return {
    insert,
    insertPattern,
    add: (typeName) => { insert(typeName, blocks.length) },
    addPattern: (pattern) => { insertPattern(pattern, blocks.length) },
    relocate: (from, slot) => { commitOpening(droppedBlocks(blocks, from, slot), droppedIndex(from, slot)) },
    move: (index, direction) => { commitOpening(movedBlocks(blocks, index, direction), index + direction) },
    duplicate: (index) => { commitOpening(duplicatedBlocks(blocks, index), index + 1) },
  }
}

/** The operations that remove a block or change what a block holds. */
function contentOps(state: EditState): Pick<BlockEditor, "remove" | "setData" | "update"> {
  const { blocks, blockTypes, expandedIndex, setExpandedIndex, commit, currentLocale } = state
  const fieldOf = (index: number, name: string): FieldConfig | undefined =>
    blockTypeNamed(blockTypes, blocks[index]?.type)?.fields.find((f) => f.name === name)
  return {
    remove: (index) => {
      commit(removedBlock(blocks, index))
      setExpandedIndex(expandedIndex === null || expandedIndex === index ? null : expandedIndex - (expandedIndex > index ? 1 : 0))
    },
    setData: (index, data) => { commit(blocks.map((block, i) => (i === index ? { ...block, data } : block))) },
    update: (index, name, fieldValue) => {
      const field = { name, config: fieldOf(index, name), locale: currentLocale }
      commit(blocks.map((block, i) => (i === index ? blockWithField(block, field, fieldValue) : block)))
    },
  }
}

/** `depth` is where this list sits when the caller knows (the canvas does); otherwise one below the widget it is drawn in. */
export function useBlockEditor({ config, value, onChange, currentLocale = "en", defaultLocale = "en" }: WidgetProps, depthOverride?: number): BlockEditor {
  const inherited = useContext(BlockDepthContext) + 1
  const blocks = blockEntriesOf(getLocalizedEditValue(value, config.localized, currentLocale))
  const blockTypes = blockTypesOf(config.options)
  const patterns = usePatternsFor()(config.name, blockTypes)
  const [expandedIndex, setExpandedIndex] = useState<number | null>(null)
  const commit = (next: BlockEntry[]): void => { onChange(setLocalizedFieldValue(value, config.localized, currentLocale, next)) }
  const state = { blocks, blockTypes, expandedIndex, setExpandedIndex, commit, currentLocale, defaultLocale }
  return { blocks, blockTypes, depth: depthOverride ?? inherited, patterns, expandedIndex, setExpandedIndex, ...placementOps(state), ...contentOps(state) }
}

/** The fields of an open block's type, each in the editing locale. */
export function BlockFields({ index, editor, field, inPlace = false }: {
  index: number
  editor: BlockEditor
  field: Pick<WidgetProps, "readOnly" | "currentLocale" | "defaultLocale">
  /** The block's body is edited on the page, so the list holds its settings only. */
  inPlace?: boolean
}): React.ReactElement | null {
  const block = editor.blocks[index]
  const blockType = blockTypeNamed(editor.blockTypes, block?.type)
  if (block === undefined || blockType === undefined) return null
  return (
    <BlockDepthContext.Provider value={editor.depth}>
      <div className="flex justify-end px-3 pt-2">
        <CopyDefaultLocale what="this block" target={{ fields: blockType.fields, data: block.data, onCopy: (data) => { editor.setData(index, data) } }} />
      </div>
      <BlockFieldList block={block} blockType={blockType} field={field} inPlace={inPlace} onField={(name, val) => { editor.update(index, name, val) }} />
    </BlockDepthContext.Provider>
  )
}

export function BlocksWidget(props: WidgetProps): React.ReactElement {
  const list = useBlockList(props)
  const { editor } = list
  const count = blockCountText(props.config.validation, editor.blocks.length)
  return (
    <RecordFieldContext.Provider value={list.recordField}>
    <div data-block-list className="pt-2" onKeyDown={(e) => { if (e.key === "Escape" && editor.expandedIndex !== null) { e.stopPropagation(); editor.setExpandedIndex(null) } }} {...list.drag.list}>
      {props.readOnly && count !== null && <BlockCount text={count} />}
      {editor.blocks.map((block, index) => (
        <React.Fragment key={`${block.type}-${index}`}>
          {!props.readOnly && <BlockInserter at={index} list={list} />}
          <BlockFrame index={index} list={list} />
        </React.Fragment>
      ))}
      {!props.readOnly && <BlockAppender list={list} count={count !== null && <BlockCount text={count} />} />}
    </div>
    </RecordFieldContext.Provider>
  )
}

/** How many blocks there are against the field's bounds, on its own line rather than floated. */
function BlockCount({ text }: { text: string }): React.ReactElement {
  return <span className="shrink-0 text-[0.7rem] text-muted-foreground">{text}</span>
}

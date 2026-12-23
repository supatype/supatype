import React, { useContext, useState } from "react"
import type { WidgetProps } from "./FieldWidget.js"
import type { BlockTypeConfig, FieldConfig, PatternConfig } from "../config.js"
import {
  getLocalizedEditValue,
  getLocalizedFallbackPlaceholder,
  setLocalizedFieldValue,
} from "../lib/localized-field.js"
import { isJsonObject } from "../lib/json.js"
import { addedBlock, blockEntriesOf, duplicatedBlocks, insertedBlocks, movedBlocks, removedBlock, type BlockEntry } from "../lib/block-ops.js"
import { seedPattern } from "../lib/block-patterns.js"
import { usePatternsFor } from "../hooks/usePatterns.js"
import { offeredBlockTypes } from "../lib/block-tree.js"
import { BlockDepthContext } from "./block-depth.js"
import { blockSummary, type BlockPreviewHint, type BlockSummary } from "../lib/block-preview.js"
import { mapEngineFields } from "../lib/normalize-admin-config.js"
import { FieldWidget as FieldWidgetComponent } from "./FieldWidget.js"
import { IconArrowDown, IconArrowUp, IconCopy, IconTrash } from "../components/icons.js"
import { Badge, Button, Card, DisclosureButton, IconButton } from "../components/ui.js"
import { CopyDefaultLocale } from "../components/CopyDefaultLocale.js"
import { BlockIcon, BlockPicker } from "./BlockPicker.js"
import { useAdminClient } from "../hooks/useAdminClient.js"
import { useStoragePreview } from "./ImageWidget.js"
import type { StorageRef } from "../lib/storage-ref.js"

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
    const preview = previewHintOf(bt["preview"])
    return {
      name,
      label: typeof bt["label"] === "string" ? bt["label"] : name,
      ...(typeof icon === "string" && { icon }),
      ...(preview !== undefined && { preview }),
      fields: mapEngineFields(bt["fields"]),
    }
  })
}

function resolveBlockSubFieldValue(
  blockData: Record<string, unknown>,
  fieldConfig: FieldConfig,
  currentLocale: string,
): unknown {
  return getLocalizedEditValue(
    blockData[fieldConfig.name],
    fieldConfig.localized,
    currentLocale,
  )
}

function resolveBlockSubFieldPlaceholder(
  blockData: Record<string, unknown>,
  fieldConfig: FieldConfig,
  currentLocale: string,
  defaultLocale: string,
): string | undefined {
  return getLocalizedFallbackPlaceholder(
    blockData[fieldConfig.name],
    fieldConfig.localized,
    currentLocale,
    defaultLocale,
  )
}

function applyBlockSubFieldChange(
  blockData: Record<string, unknown>,
  fieldConfig: FieldConfig,
  currentLocale: string,
  value: unknown,
): Record<string, unknown> {
  return {
    ...blockData,
    [fieldConfig.name]: setLocalizedFieldValue(
      blockData[fieldConfig.name],
      fieldConfig.localized,
      currentLocale,
      value,
    ),
  }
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
  /** The types the add menu offers: all of them, bar those that would nest past the depth limit. */
  addableTypes: BlockTypeConfig[]
  /** The patterns this field is offered, as the project declared them. */
  patterns: PatternConfig[]
  expandedIndex: number | null
  setExpandedIndex: (index: number | null) => void
  add: (typeName: string) => void
  /** Adds a pattern's blocks at the end, seeded for the default language. */
  addPattern: (pattern: PatternConfig) => void
  remove: (index: number) => void
  /** Replaces the fields of the block at `index` in one write. */
  setData: (index: number, data: Record<string, unknown>) => void
  update: (index: number, fieldName: string, fieldValue: unknown) => void
  move: (index: number, direction: -1 | 1) => void
  duplicate: (index: number) => void
}

/** `block` with `fieldName` set to `fieldValue`, in the editing locale when its type declares the field. */
function withField(block: BlockEntry, field: { name: string; config: FieldConfig | undefined; locale: string }, fieldValue: unknown): BlockEntry {
  const data = field.config
    ? applyBlockSubFieldChange(block.data, field.config, field.locale, fieldValue)
    : { ...block.data, [field.name]: fieldValue }
  return { ...block, data }
}

/** `depth` is where this list sits when the caller knows (the canvas does); otherwise one below the widget it is drawn in. */
export function useBlockEditor({ config, value, onChange, currentLocale = "en", defaultLocale = "en" }: WidgetProps, depthOverride?: number): BlockEditor {
  const depth = depthOverride ?? useContext(BlockDepthContext) + 1
  const blocks = blockEntriesOf(getLocalizedEditValue(value, config.localized, currentLocale))
  const blockTypes = blockTypesOf(config.options)
  const addableTypes = offeredBlockTypes(blockTypes, depth)
  const patterns = usePatternsFor()(config.name, addableTypes)
  const [expandedIndex, setExpandedIndex] = useState<number | null>(null)
  const commit = (next: BlockEntry[]): void => { onChange(setLocalizedFieldValue(value, config.localized, currentLocale, next)) }
  /** Commits `next` when there is one, then opens the block at `open`. */
  const commitOpening = (next: BlockEntry[] | null, open: number): void => {
    if (next === null) return
    commit(next)
    setExpandedIndex(open)
  }
  const fieldOf = (index: number, name: string): FieldConfig | undefined =>
    blockTypes.find((bt) => bt.name === blocks[index]?.type)?.fields.find((f) => f.name === name)

  return {
    blocks,
    blockTypes,
    depth,
    addableTypes,
    patterns,
    expandedIndex,
    setExpandedIndex,
    add: (typeName) => { commitOpening(addedBlock(blocks, typeName), blocks.length) },
    addPattern: (pattern) => {
      const entries = seedPattern(pattern, blockTypes, defaultLocale)
      commitOpening(insertedBlocks(blocks, entries, blocks.length), blocks.length)
    },
    remove: (index) => { commit(removedBlock(blocks, index)); if (expandedIndex === index) setExpandedIndex(null) },
    setData: (index, data) => { commit(blocks.map((block, i) => (i === index ? { ...block, data } : block))) },
    update: (index, name, fieldValue) => {
      const field = { name, config: fieldOf(index, name), locale: currentLocale }
      commit(blocks.map((block, i) => (i === index ? withField(block, field, fieldValue) : block)))
    },
    move: (index, direction) => { commitOpening(movedBlocks(blocks, index, direction), index + direction) },
    duplicate: (index) => { commitOpening(duplicatedBlocks(blocks, index), index + 1) },
  }
}

/** The fields of an open block's type, each in the editing locale. */
export function BlockFields({ index, editor, field }: {
  index: number
  editor: BlockEditor
  field: Pick<WidgetProps, "readOnly" | "currentLocale" | "defaultLocale">
}): React.ReactElement | null {
  const { readOnly, currentLocale = "en", defaultLocale = "en" } = field
  const block = editor.blocks[index]
  const blockType = editor.blockTypes.find((bt) => bt.name === block?.type)
  if (block === undefined || blockType === undefined) return null
  return (
    <BlockDepthContext.Provider value={editor.depth}>
    <div className="p-3">
      <div className="mb-2 flex justify-end">
        <CopyDefaultLocale what="this block" target={{ fields: blockType.fields, data: block.data, onCopy: (data) => { editor.setData(index, data) } }} />
      </div>
      {blockType.fields.map((fieldConfig) => (
        <FieldWidgetComponent
          key={`${fieldConfig.name}-${currentLocale}`}
          config={fieldConfig}
          value={resolveBlockSubFieldValue(block.data, fieldConfig, currentLocale)}
          localePlaceholder={resolveBlockSubFieldPlaceholder(block.data, fieldConfig, currentLocale, defaultLocale)}
          onChange={(val) => { editor.update(index, fieldConfig.name, val) }}
          readOnly={readOnly}
          currentLocale={currentLocale}
          defaultLocale={defaultLocale}
        />
      ))}
    </div>
    </BlockDepthContext.Provider>
  )
}

/** One block: its header, and its fields while it is open. */
function BlockCard({ index, editor, field }: {
  index: number
  editor: BlockEditor
  field: Pick<WidgetProps, "readOnly" | "currentLocale" | "defaultLocale">
}): React.ReactElement {
  const block = editor.blocks[index]!
  const blockType = editor.blockTypes.find((bt) => bt.name === block.type)
  const isExpanded = editor.expandedIndex === index
  const { currentLocale = "en", defaultLocale = "en" } = field
  const summary = blockType?.preview === undefined ? null : blockSummary(block, blockType, currentLocale, defaultLocale)
  return (
    <Card className="mb-2 overflow-hidden rounded-lg bg-transparent">
      <BlockHeader
        block={{ label: blockType?.label ?? block.type, ...(blockType?.icon !== undefined && { icon: blockType.icon }), summary, index, count: editor.blocks.length, depth: editor.depth }}
        disclosure={{ open: isExpanded, onToggle: () => { editor.setExpandedIndex(isExpanded ? null : index) } }}
        actions={field.readOnly ? null : {
          move: (direction) => { editor.move(index, direction) },
          duplicate: () => { editor.duplicate(index) },
          remove: () => { editor.remove(index) },
        }}
      />
      {isExpanded && <BlockFields index={index} editor={editor} field={field} />}
    </Card>
  )
}

/** "+ Add block", which opens the block picker; picking a type adds it and closes the picker. */
function AddBlock({ editor, count }: { editor: BlockEditor; count: string | null }): React.ReactElement {
  const [showPicker, setShowPicker] = useState(false)
  return (
    <div className="mt-2 flex items-center justify-between gap-2">
      <Button type="button" size="md" onClick={() => { setShowPicker(true) }}>
        + Add block
      </Button>
      {count !== null && <BlockCount text={count} />}
      {showPicker && (
        <BlockPicker
          blockTypes={editor.addableTypes}
          patterns={{ available: editor.patterns, onPick: (pattern) => { editor.addPattern(pattern); setShowPicker(false) } }}
          onPick={(name) => { editor.add(name); setShowPicker(false) }}
          onClose={() => { setShowPicker(false) }}
        />
      )}
    </div>
  )
}

export function BlocksWidget(props: WidgetProps): React.ReactElement {
  const editor = useBlockEditor(props)
  const count = blockCountText(props.config.validation, editor.blocks.length)
  return (
    <div>
      {props.readOnly && count !== null && <BlockCount text={count} />}
      {editor.blocks.map((block, index) => <BlockCard key={`${block.type}-${index}`} index={index} editor={editor} field={props} />)}
      {!props.readOnly && <AddBlock editor={editor} count={count} />}
    </div>
  )
}

/** How many blocks there are against the field's bounds, on its own line rather than floated. */
function BlockCount({ text }: { text: string }): React.ReactElement {
  return <span className="shrink-0 text-[0.7rem] text-muted-foreground">{text}</span>
}

interface BlockActions {
  move: (direction: -1 | 1) => void
  duplicate: () => void
  remove: () => void
}

/** Which block a header heads: its type's label and icon, and where it sits among the blocks. */
interface BlockPlace {
  label: string
  icon?: string
  /** What the type's preview hint reads from the block; null for a type with no hint. */
  summary: BlockSummary | null
  index: number
  count: number
  /** How many levels deep the list is; shown beside the label from the second on. */
  depth: number
}

/**
 * A block's row: a disclosure button naming its type, which opens and closes it from the pointer or
 * the keyboard, then icon buttons for its actions, named for a screen reader.
 */
function BlockHeader({ block, disclosure, actions }: {
  block: BlockPlace
  disclosure: { open: boolean; onToggle: () => void }
  actions: BlockActions | null
}): React.ReactElement {
  const { label } = block
  return (
    <div data-block-header className="flex w-full items-center justify-between bg-secondary pr-3 text-[0.85rem] text-foreground">
      <DisclosureButton open={disclosure.open} className="flex-1 px-3 py-2 font-medium" onClick={disclosure.onToggle}>
        <BlockHeading block={block} />
      </DisclosureButton>
      {actions !== null && (
        <div className="flex items-center gap-0.5">
          <BlockButton name={`Move ${label} up`} onClick={() => { actions.move(-1) }} disabled={block.index === 0}><IconArrowUp /></BlockButton>
          <BlockButton name={`Move ${label} down`} onClick={() => { actions.move(1) }} disabled={block.index === block.count - 1}><IconArrowDown /></BlockButton>
          <BlockButton name={`Duplicate ${label}`} onClick={actions.duplicate}><IconCopy size={14} /></BlockButton>
          <BlockButton name={`Delete ${label}`} onClick={actions.remove} danger><IconTrash /></BlockButton>
        </div>
      )}
    </div>
  )
}

/** The type's icon and label: the whole heading with no hint, a badge beside the title with one. */
function BlockHeading({ block }: { block: BlockPlace }): React.ReactElement {
  const { label, icon, summary } = block
  const type = (
    <span data-block-type className="inline-flex items-center gap-2">
      <BlockIcon name={icon} size={summary === null ? 16 : 12} />
      {label}
    </span>
  )
  const depth = block.depth > 1 ? <Badge data-block-depth variant="outline" className="ml-2 shrink-0 font-normal">Level {block.depth}</Badge> : null
  if (summary === null) return <>{type}{depth}</>
  const dim = summary.fallback ? "opacity-60" : ""
  return (
    <>
      {summary.media !== undefined && <BlockThumb media={summary.media} />}
      <span className={`flex min-w-0 flex-1 flex-col ${dim}`}>
        <span data-block-title className="truncate">{summary.title ?? label}</span>
        {summary.subtitle !== undefined && <span data-block-subtitle className="truncate text-xs font-normal text-muted-foreground">{summary.subtitle}</span>}
      </span>
      <Badge variant="outline" className="shrink-0 font-normal">{type}</Badge>
      {depth}
    </>
  )
}

/** The block's image, small, from the same source the image field's own preview reads. */
function BlockThumb({ media }: { media: StorageRef }): React.ReactElement {
  const url = useStoragePreview(useAdminClient(), media)
  return <img data-block-thumb src={url ?? undefined} alt="" className="h-8 w-8 shrink-0 rounded border border-border object-cover" />
}

function BlockButton({ name, children, danger = false, ...props }: {
  name: string
  children: React.ReactNode
  danger?: boolean
} & Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "disabled">): React.ReactElement {
  return (
    <IconButton label={name} {...(danger && { className: "hover:text-destructive-text" })} {...props}>
      {children}
    </IconButton>
  )
}

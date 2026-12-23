import React, { useContext, useState } from "react"
import type { BlockTypeConfig, FieldConfig } from "../config.js"
import { LocaleContext } from "../hooks/useLocale.js"
import {
  blockLines,
  diffRichText,
  diffBlocks,
  readableValue,
  richTextView,
  summaryKind,
  type BlockChange,
  type BlockLine,
  type ReadLocale,
} from "../lib/value-summary.js"
import { blockEntriesOf } from "../lib/block-ops.js"
import { blockTypesOf } from "../widgets/BlocksWidget.js"
import { Badge, TextLink } from "./ui.js"

/** The language a summary is read in: the one being edited, or English where no locale provider wraps the view. */
function useReadLocale(): ReadLocale {
  const locale = useContext(LocaleContext)
  return { current: locale?.currentLocale ?? "en", default: locale?.defaultLocale ?? "en" }
}

/** A block as a chip: its type's label, and its title when its preview hint finds one. */
function BlockChip({ line }: { line: BlockLine }): React.ReactElement {
  return (
    <Badge data-block-chip variant="indigo" className="mr-1">
      {line.label}{line.title !== null ? `: ${line.title}` : ""}
    </Badge>
  )
}

/** A blocks value as a list of names with their preview titles. */
function BlockList({ lines }: { lines: BlockLine[] }): React.ReactElement {
  return (
    <ol className="list-decimal pl-5 text-[0.8rem]">
      {lines.map((line, i) => (
        <li key={`${line.type}-${i}`} data-block-line>
          {line.label}{line.title !== null && <span className="text-muted-foreground">{`: ${line.title}`}</span>}
        </li>
      ))}
    </ol>
  )
}

/** Rich text as its words, then a chip for each block inside it. */
function RichTextSummary({ text, blocks }: { text: string; blocks: BlockLine[] }): React.ReactElement {
  return (
    <div className="text-[0.8rem]">
      <span data-rich-text className="line-clamp-3 whitespace-pre-wrap">{text === "" ? "(no text)" : text}</span>
      {blocks.length > 0 && <div className="mt-1">{blocks.map((line, i) => <BlockChip key={`${line.type}-${i}`} line={line} />)}</div>}
    </div>
  )
}

/** The summary of a rich text or blocks value, or null when `value` is neither. */
function summaryOf(value: unknown, field: FieldConfig | undefined, locale: ReadLocale): React.ReactElement | null {
  const readable = readableValue(value, field, locale)
  const types = blockTypesOf(field?.options)
  const kind = summaryKind(readable, field)
  if (kind === "blocks") return <BlockList lines={blockLines(readable, types, locale)} />
  const view = kind === "richtext" ? richTextView(readable, types, locale) : null
  return view === null ? null : <RichTextSummary text={view.text} blocks={view.blocks} />
}

/**
 * A rich text or blocks value as a readable summary, with its raw JSON one click away. Any
 * other value is shown as `raw`, the caller's own rendering of it.
 */
export function ValueSummary({ value, field, raw }: { value: unknown; field?: FieldConfig; raw: React.ReactNode }): React.ReactElement {
  const locale = useReadLocale()
  const [showRaw, setShowRaw] = useState(false)
  const summary = summaryOf(value, field, locale)
  if (summary === null) return <>{raw}</>
  return (
    <div>
      {showRaw ? raw : summary}
      <TextLink className="mt-1 text-[0.7rem]" onClick={() => { setShowRaw((on) => !on) }}>{showRaw ? "Summary" : "JSON"}</TextLink>
    </div>
  )
}

const STATUS_BADGE: Record<BlockChange["status"], { label: string; variant: "green" | "red" | "yellow" | "blue" | "outline" }> = {
  same: { label: "Same", variant: "outline" },
  added: { label: "Added", variant: "green" },
  removed: { label: "Removed", variant: "red" },
  moved: { label: "Moved", variant: "blue" },
  changed: { label: "Changed", variant: "yellow" },
}

/** One block of a comparison: what became of it, and for an edited block each field's words before and after. */
function BlockChangeRow({ change }: { change: BlockChange }): React.ReactElement {
  const { label, variant } = STATUS_BADGE[change.status]
  const move = change.status === "moved" ? ` (${change.from + 1} to ${change.to + 1})` : ""
  return (
    <li data-block-change={change.status} className="text-[0.8rem]">
      <Badge variant={variant} className="mr-1">{label}</Badge>
      {change.block.label}{change.block.title !== null && `: ${change.block.title}`}{move}
      {change.status === "changed" && (
        <ul className="ml-6 list-disc text-xs">
          {change.fields.map((f) => <li key={f.field}>{f.field}: <span className="font-mono">{f.from}</span> to <span className="font-mono">{f.to}</span></li>)}
        </ul>
      )}
    </li>
  )
}

/** The blocks of a comparison, those that did not change left out unless nothing did. */
function BlockChanges({ changes }: { changes: BlockChange[] }): React.ReactElement | null {
  const shown = changes.filter((c) => c.status !== "same")
  if (shown.length === 0) return null
  return <ul className="space-y-1">{shown.map((c, i) => <BlockChangeRow key={`${c.status}-${i}`} change={c} />)}</ul>
}

/**
 * Two versions of a rich text or blocks field compared: the words that changed and the blocks
 * added, removed, moved or edited, with the raw JSON of each side one click away. Null when the
 * field is neither a document nor a list, `raw` is shown alone.
 */
export function ValueDiff({ before, after, field, raw }: {
  before: unknown
  after: unknown
  field: FieldConfig
  raw: React.ReactNode
}): React.ReactElement {
  const locale = useReadLocale()
  const [showRaw, setShowRaw] = useState(false)
  const types: BlockTypeConfig[] = blockTypesOf(field.options)
  const [from, to] = [readableValue(before, field, locale), readableValue(after, field, locale)]
  if (JSON.stringify(from) === JSON.stringify(to)) return <span className="text-xs text-muted-foreground">No change</span>
  const body = field.widget === "blocks"
    ? <BlockChanges changes={diffBlocks(blockEntriesOf(from), blockEntriesOf(to), types, locale)} />
    : richTextChanges(from, to, { types, locale })
  if (body === null) return <>{raw}</>
  return (
    <div>
      {showRaw ? raw : body}
      <TextLink className="mt-1 text-[0.7rem]" onClick={() => { setShowRaw((on) => !on) }}>{showRaw ? "Summary" : "JSON"}</TextLink>
    </div>
  )
}

function richTextChanges(before: unknown, after: unknown, read: { types: BlockTypeConfig[]; locale: ReadLocale }): React.ReactElement | null {
  const change = diffRichText(before, after, read.types, read.locale)
  if (change === null) return null
  return (
    <div className="space-y-1">
      {change.text !== null && <div className="text-xs">Text: <span className="font-mono">{change.text.from}</span> to <span className="font-mono">{change.text.to}</span></div>}
      <BlockChanges changes={change.blocks} />
    </div>
  )
}

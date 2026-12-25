import React, { useEffect, useRef } from "react"
import { Button, IconButton } from "../components/ui.js"
import { IconPlus } from "../components/icons.js"
import type { BlockTypeConfig } from "../config.js"
import { cn } from "../lib/utils.js"
import type { BlockList } from "./block-list.js"

/** The type a click on the empty line adds: the first that is nothing but one piece of rich text. */
function defaultTextType(blockTypes: readonly BlockTypeConfig[]): BlockTypeConfig | undefined {
  return blockTypes.find((type) => type.fields.length === 1 && type.fields[0]?.widget === "richtext")
}

/**
 * Puts the caret in the block just added at the end, once it is drawn: the last thing before the
 * appender's own row. Returns the row's ref and the call that asks for the caret.
 */
function useCaretInNewBlock(count: number): { row: React.RefObject<HTMLDivElement | null>; ask: () => void } {
  const row = useRef<HTMLDivElement>(null)
  const asked = useRef(false)
  useEffect(() => {
    if (!asked.current) return
    asked.current = false
    const added = row.current?.closest("[data-block-appender]")?.previousElementSibling
    added?.querySelector<HTMLElement>("[contenteditable]")?.focus()
  }, [count])
  return { row, ask: () => { asked.current = true } }
}

/** The quiet line itself: a click starts writing, and "/" typed on it opens the block picker. */
function AppenderLine({ label, nested, on }: { label: string; nested: boolean; on: { start: () => void; pick: () => void } }): React.ReactElement {
  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key !== "/") return
    event.preventDefault()
    on.pick()
  }
  return (
    <Button type="button" variant="ghost" aria-label={label} className={cn("min-w-0 flex-1 cursor-text font-normal text-muted-foreground/60 hover:bg-transparent", nested ? "text-sm" : "text-lg")} onClick={on.start} onKeyDown={onKeyDown}>
      Type / to choose a block
    </Button>
  )
}

/**
 * The end of a blocks field in the document: the line, which starts a text block where the field
 * allows one and opens the block picker where it does not, and a small dark "+" for the picker.
 */
export function DefaultAppender({ list, onPick }: { list: BlockList; onPick: () => void }): React.ReactElement {
  const { blocks, blockTypes, depth, add } = list.editor
  const textType = defaultTextType(blockTypes)
  const caret = useCaretInNewBlock(blocks.length)
  const start = (): void => {
    if (textType === undefined) { onPick(); return }
    caret.ask()
    add(textType.name)
  }
  return (
    <div ref={caret.row} data-default-appender className="flex min-w-0 flex-1 items-center gap-2">
      <AppenderLine label={textType === undefined ? "Choose a block" : "Add a text block"} nested={depth > 1} on={{ start, pick: onPick }} />
      <IconButton label="Add block" variant="primary" className="h-6 w-6 border-foreground bg-foreground text-background" onClick={onPick}>
        <IconPlus size={14} />
      </IconButton>
    </div>
  )
}

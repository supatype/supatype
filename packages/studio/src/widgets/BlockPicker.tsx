import React, { useEffect } from "react"
import type { BlockTypeConfig, PatternConfig } from "../config.js"
import { Icon, IconSquare, hasIcon } from "../components/icons.js"
import { Button, Card, Dialog } from "../components/ui.js"

/**
 * A block type's icon. One the schema names but Studio does not have draws a plain square, never
 * the name as text; a type with no icon draws nothing.
 */
export function BlockIcon({ name, size }: { name: string | undefined; size: number }): React.ReactElement | null {
  if (name === undefined) return null
  return hasIcon(name) ? <Icon name={name} size={size} /> : <IconSquare size={size} />
}

/**
 * The one place a block type is chosen: a dialog listing the field's block types, each with its
 * icon and label. The blocks widget opens it from "Add block", and the canvas opens it when the
 * page asks for a block at a position.
 */
export function BlockPicker({ blockTypes, patterns, anchor, onPick, onClose }: {
  blockTypes: readonly BlockTypeConfig[]
  /** Where to open it, in viewport pixels, as a menu beside the page's plus; centred as a dialog when none. */
  anchor?: { x: number; y: number }
  /** The patterns this field is offered; the group is left out when there are none. */
  patterns?: PatternChoice
  onPick: (typeName: string) => void
  onClose: () => void
}): React.ReactElement {
  const choices = (
    <>
      <div className="flex flex-col gap-2">
        {blockTypes.map((bt) => (
          <Button key={bt.name} type="button" className="w-full justify-start" onClick={() => { onPick(bt.name) }}>
            <BlockIcon name={bt.icon} size={14} />
            {bt.label}
          </Button>
        ))}
      </div>
      {patterns !== undefined && patterns.available.length > 0 && <PatternGroup patterns={patterns} />}
    </>
  )
  if (anchor !== undefined) return <AnchoredPicker anchor={anchor} onClose={onClose}>{choices}</AnchoredPicker>
  return <Dialog title="Add block" actions={<Button type="button" onClick={onClose}>Cancel</Button>}>{choices}</Dialog>
}

/** The picker's size, so a menu opened near the right or bottom edge is moved to stay on screen. */
const PICKER_WIDTH = 288
const PICKER_MAX_HEIGHT = 384

/**
 * The picker as a menu at a point, over the page: a click anywhere outside it, or Escape, closes
 * it. The page's frame is under it, and a click there never reaches Studio's own listeners, so a
 * backdrop covers the whole window to catch it.
 */
function AnchoredPicker({ anchor, onClose, children }: { anchor: { x: number; y: number }; onClose: () => void; children: React.ReactNode }): React.ReactElement {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => { if (event.key === "Escape") onClose() }
    document.addEventListener("keydown", onKey)
    return () => { document.removeEventListener("keydown", onKey) }
  }, [onClose])
  const left = Math.max(8, Math.min(anchor.x, window.innerWidth - PICKER_WIDTH - 8))
  const top = Math.max(8, Math.min(anchor.y, window.innerHeight - PICKER_MAX_HEIGHT - 8))
  return (
    <div className="fixed inset-0 z-50" data-ui="picker-backdrop" onMouseDown={onClose}>
      <Card role="dialog" aria-label="Add block" className="absolute max-h-96 overflow-y-auto p-1.5 shadow-xl" style={{ left, top, width: PICKER_WIDTH }} onMouseDown={(event) => { event.stopPropagation() }}>
        {children}
      </Card>
    </div>
  )
}

/** The patterns on offer and what choosing one does. */
export interface PatternChoice {
  available: readonly PatternConfig[]
  onPick: (pattern: PatternConfig) => void
}

/** The "Patterns" group: each pattern by its label, with its description beneath when it has one. */
function PatternGroup({ patterns }: { patterns: PatternChoice }): React.ReactElement {
  return (
    <div className="mt-4 flex flex-col gap-2" role="group" aria-label="Patterns">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Patterns</h3>
      {patterns.available.map((pattern) => (
        <Button key={pattern.name} type="button" className="h-auto w-full flex-col items-start py-2" onClick={() => { patterns.onPick(pattern) }}>
          {pattern.label}
          {pattern.description !== undefined && <span className="text-xs font-normal text-muted-foreground">{pattern.description}</span>}
        </Button>
      ))}
    </div>
  )
}

import React from "react"
import type { BlockTypeConfig, PatternConfig } from "../config.js"
import { Icon, hasIcon } from "../components/icons.js"
import { Button, Dialog } from "../components/ui.js"

/** The mark for an icon Studio has no drawing for: a one or two character glyph as given ("!"), else the label's first letter. */
function fallbackMark(name: string, label: string | undefined): string {
  if (name.length <= 2) return name
  return (label ?? name).charAt(0).toUpperCase()
}

/**
 * A block type's icon. One the schema names but Studio does not have draws its glyph, or the first
 * letter of the block's label, in a small rounded square, never an empty box; a type with no icon draws nothing.
 */
export function BlockIcon({ name, size, label }: { name: string | undefined; size: number; label?: string | undefined }): React.ReactElement | null {
  if (name === undefined) return null
  if (hasIcon(name)) return <Icon name={name} size={size} />
  return (
    <span data-block-icon-fallback aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * 0.7) }} className="inline-flex shrink-0 items-center justify-center rounded-[3px] border border-current font-semibold leading-none">
      {fallbackMark(name, label)}
    </span>
  )
}

/**
 * The one place a block type is chosen: a dialog listing the field's block types, each with its
 * icon and label. The blocks widget opens it from "Add block", and the canvas opens it when the
 * page asks for a block at a position.
 */
export function BlockPicker({ blockTypes, patterns, onPick, onClose }: {
  blockTypes: readonly BlockTypeConfig[]
  /** The patterns this field is offered; the group is left out when there are none. */
  patterns?: PatternChoice
  onPick: (typeName: string) => void
  onClose: () => void
}): React.ReactElement {
  return (
    <Dialog title="Add block" actions={<Button type="button" onClick={onClose}>Cancel</Button>}>
      <div className="flex flex-col gap-2">
        {blockTypes.map((bt) => (
          <Button key={bt.name} type="button" className="w-full justify-start" onClick={() => { onPick(bt.name) }}>
            <BlockIcon name={bt.icon} label={bt.label} size={14} />
            {bt.label}
          </Button>
        ))}
      </div>
      {patterns !== undefined && patterns.available.length > 0 && <PatternGroup patterns={patterns} />}
    </Dialog>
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

import React from "react"
import type { BlockTypeConfig } from "../config.js"
import { Icon, IconSquare, hasIcon } from "../components/icons.js"
import { Button, Dialog } from "../components/ui.js"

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
export function BlockPicker({ blockTypes, onPick, onClose }: {
  blockTypes: readonly BlockTypeConfig[]
  onPick: (typeName: string) => void
  onClose: () => void
}): React.ReactElement {
  return (
    <Dialog title="Add block" actions={<Button type="button" onClick={onClose}>Cancel</Button>}>
      <div className="flex flex-col gap-2">
        {blockTypes.map((bt) => (
          <Button key={bt.name} type="button" className="w-full justify-start" onClick={() => { onPick(bt.name) }}>
            <BlockIcon name={bt.icon} size={14} />
            {bt.label}
          </Button>
        ))}
      </div>
    </Dialog>
  )
}

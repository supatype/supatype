import React from "react"
import type { GalleyBar } from "../views/GalleyView.js"
import { IconMoreVertical } from "./icons.js"
import { statusLabels, type Publishing } from "./PublishBar.js"
import { PublishSplitButton } from "./PublishMenu.js"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu.js"
import { Badge, Button, IconButton, SavedNotice } from "./ui.js"

export interface RecordActions {
  onDuplicate?: () => void
  onDelete?: () => void
}

/** The record's status, its save, its publishing and its rarer acts, at the right of Galley's top bar. */
export function GalleyActions({ bar, publishing, actions }: { bar: GalleyBar; publishing: Publishing | null; actions: RecordActions }): React.ReactElement {
  return (
    <>
      {publishing !== null && <StatusBadge publishing={publishing} />}
      {bar.onSave !== undefined && <SaveButton bar={bar} onSave={bar.onSave} publishing={publishing} />}
      {publishing !== null && (
        <PublishSplitButton panel={publishing.view.panel} title={publishing.view.title} busy={publishing.view.busy} actions={publishing.actions} className="grow-0 basis-auto" compact />
      )}
      <RecordMenu {...actions} />
    </>
  )
}

function StatusBadge({ publishing }: { publishing: Publishing }): React.ReactElement {
  const { panel } = publishing.view
  const status = panel.changed ? { label: "Changed", variant: "yellow" as const } : statusLabels[panel.status]
  return <Badge data-galley-status variant={status.variant} className="max-sm:hidden">{status.label}</Badge>
}

function SaveButton({ bar, onSave, publishing }: { bar: GalleyBar; onSave: () => void; publishing: Publishing | null }): React.ReactElement {
  const label = publishing === null ? "Save" : "Save draft"
  return (
    <>
      <SavedNotice at={publishing === null ? bar.savedAt : (publishing.view.savedAt ?? null)} />
      <Button variant={publishing === null ? "primary" : "secondary"} size="sm" disabled={publishing?.view.busy ?? bar.saving} onClick={onSave}>
        {bar.saving ? "Saving..." : label}
      </Button>
    </>
  )
}

function RecordMenu({ onDuplicate, onDelete }: RecordActions): React.ReactElement | null {
  if (onDuplicate === undefined && onDelete === undefined) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="More actions"><IconMoreVertical size={14} /></IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {onDuplicate !== undefined && <DropdownMenuItem onSelect={onDuplicate}>Duplicate</DropdownMenuItem>}
        {onDelete !== undefined && <DropdownMenuItem className="text-destructive-text" onSelect={onDelete}>Delete</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

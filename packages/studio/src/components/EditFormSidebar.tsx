import React, { useState } from "react"
import type { FieldConfig } from "../config.js"
import { BlockIcon } from "../widgets/BlockPicker.js"
import { LevelBadge } from "../widgets/BlocksWidget.js"
import { useBlockInspector, type InspectedBlock } from "./block-inspector.js"
import { EditFormFieldList } from "./EditFormFieldList.js"
import { IconChevronDown, IconX } from "./icons.js"
import { Button, DisclosureButton, IconButton, SavedNotice, Tabs } from "./ui.js"
import { cn } from "../lib/utils.js"

/** The sidebar's actions stack, each as wide as the sidebar. */
const FULL_WIDTH = "w-full justify-center"

type SidebarTab = "record" | "block"

export interface EditFormSidebarProps {
  /**
   * Publishing controls, when the view has them.
   *
   * A slot rather than a rendered section: what goes here supplies its own heading, so a model that
   * keeps no versions leaves no empty titled block behind. When given it holds the form's save too
   * ("Save draft", beside Publish), and the plain Save below is left out so there are not two.
   */
  publishing?: React.ReactNode
  /** Opens the preview slide-over, below the publishing status it previews the result of. */
  previewAction?: React.ReactNode
  /** The record's own fields, drawn above the meta fields on the Record tab: what the main column does not hold. */
  recordFields?: React.ReactNode
  metaFields: FieldConfig[]
  values: Record<string, unknown>
  onChange: (fieldName: string, value: unknown) => void
  keyColumns: readonly string[]
  currentLocale: string
  defaultLocale: string
  recordSyncKey: string
  saving: boolean
  /** Saves the form; left out for a reader who may not change the record, so no Save is offered. */
  onSave?: () => void
  /** When the last save landed, so "Saved" shows beside Save for a moment; null before one has. */
  savedAt?: number | null
  isCreate?: boolean
  onDuplicate?: () => void
  onDelete?: () => void
  /** Drawn as part of the page frame, with no card of its own: the host docks it and gives it the border and the scroll. */
  docked?: boolean
}

/**
 * Which tab shows. It follows the inspected block: Block when one becomes inspected, Record when
 * none is. Between those moves the writer's own pick of a tab stands.
 */
export function useSidebarTab(inspectedId: string | undefined): [SidebarTab, (tab: SidebarTab) => void] {
  const followed: SidebarTab = inspectedId === undefined ? "record" : "block"
  const [state, setState] = useState({ id: inspectedId, tab: followed })
  if (state.id !== inspectedId) setState({ id: inspectedId, tab: followed })
  const tab = state.id === inspectedId ? state.tab : followed
  return [tab, (next) => { setState({ id: inspectedId, tab: next }) }]
}

/** The record's sidebar: its settings on the Record tab, and the block being edited on the Block tab, as Gutenberg's does. */
export function EditFormSidebar(props: EditFormSidebarProps): React.ReactElement {
  const { inspected, inspect } = useBlockInspector()
  const [tab, setTab] = useSidebarTab(inspected?.id)
  return (
    <aside className={props.docked === true ? "flex flex-col gap-4 p-4" : "st-edit-sidebar"} aria-label="Record metadata">
      {inspected !== null && (
        <Tabs
          tabs={{ label: "Sidebar", size: "sm", items: [{ id: "record", label: "Record" }, { id: "block", label: "Block" }] }}
          value={tab}
          onChange={setTab}
        />
      )}
      {inspected !== null && tab === "block" ? (
        <BlockPanel block={inspected} onClose={() => { inspected.onClose?.(); inspect(null) }} />
      ) : (
        <RecordPanel {...props} />
      )}
      <SidebarActions {...props} onBlock={inspected !== null && tab === "block"} />
    </aside>
  )
}

/** The inspected block: what it is, a way to let go of it, and its fields. */
export function BlockPanel({ block, onClose, footer }: { block: InspectedBlock; onClose: () => void; footer?: React.ReactNode }): React.ReactElement {
  return (
    <div className="st-edit-sidebar-section" role="tabpanel" aria-label="Block">
      <div className="mb-3 flex items-center gap-2">
        <BlockIcon name={block.icon} label={block.label} size={16} />
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{block.label}</h3>
        <LevelBadge depth={block.depth} />
        <IconButton label="Close block settings" onClick={onClose}><IconX size={14} /></IconButton>
      </div>
      {block.description !== undefined && <p data-block-description className="-mt-1 mb-4 text-xs leading-relaxed text-muted-foreground">{block.description}</p>}
      {block.fields()}
      {footer}
    </div>
  )
}

/** A group of the Record tab that opens and closes in place, so the tab reads as a few headings and not one long stack. */
function SidebarSection({ title, open: initial = true, children }: { title: string; open?: boolean; children: React.ReactNode }): React.ReactElement {
  const [open, setOpen] = useState(initial)
  return (
    <section data-sidebar-section={title} className="border-b border-border pb-2">
      <DisclosureButton open={open} className="rounded-md px-1 py-1.5" onClick={() => { setOpen(!open) }}>
        <span className="st-edit-sidebar-title flex-1">{title}</span>
        <span className={cn("text-muted-foreground transition-transform", open && "rotate-180")}><IconChevronDown size={14} /></span>
      </DisclosureButton>
      {open && <div className="flex flex-col gap-3 pt-2">{children}</div>}
    </section>
  )
}

function RecordPanel({ publishing, previewAction, recordFields, metaFields, values, onChange, keyColumns, currentLocale, defaultLocale, recordSyncKey }: EditFormSidebarProps): React.ReactElement {
  return (
    <>
      {publishing}
      {previewAction !== undefined && <SidebarSection title="Preview links">{previewAction}</SidebarSection>}
      {recordFields !== undefined && <SidebarSection title="Fields">{recordFields}</SidebarSection>}
      {metaFields.length > 0 && (
        <SidebarSection title="Record info" open={false}>
          <EditFormFieldList
            fields={metaFields}
            values={values}
            onChange={onChange}
            keyColumns={keyColumns}
            currentLocale={currentLocale}
            defaultLocale={defaultLocale}
            recordSyncKey={recordSyncKey}
            slugFollowSource={false}
            variant="meta"
          />
        </SidebarSection>
      )}
    </>
  )
}

/** Save, then Duplicate and Delete. Those two act on the record, so they are left off the Block tab, where they would read as acting on the block. */
function SidebarActions({ publishing, onSave, saving, savedAt = null, isCreate = false, onDuplicate, onDelete, onBlock }: EditFormSidebarProps & { onBlock: boolean }): React.ReactElement {
  return (
    <div className="st-edit-sidebar-actions">
      {publishing === undefined && onSave !== undefined && (
        <Button type="button" variant="primary" size="md" className={FULL_WIDTH} onClick={onSave} disabled={saving}>
          {saving ? "Saving..." : "Save"}
        </Button>
      )}
      {publishing === undefined && onSave !== undefined && <SavedNotice at={savedAt} />}
      {!isCreate && !onBlock && onDuplicate && (
        <Button type="button" size="md" className={FULL_WIDTH} onClick={onDuplicate}>
          Duplicate
        </Button>
      )}
      {!isCreate && !onBlock && onDelete && (
        <Button type="button" variant="destructive" size="md" className={FULL_WIDTH} onClick={onDelete}>
          Delete
        </Button>
      )}
    </div>
  )
}

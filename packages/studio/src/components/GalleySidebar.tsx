import React, { useState } from "react"
import type { FieldConfig } from "../config.js"
import type { RecordForm } from "./record-form.js"
import { useBlockInspector, type InspectedBlock } from "./block-inspector.js"
import { EditFormFieldList } from "./EditFormFieldList.js"
import { GalleySection, useOpenSections, type OpenSections } from "./GalleySections.js"
import { GalleySummary, linkFieldOf } from "./GalleySummary.js"
import { IconHistory, IconX } from "./icons.js"
import type { Publishing } from "./PublishBar.js"
import { Button, IconButton, Tabs } from "./ui.js"
import { RecordFieldContext } from "../widgets/block-depth.js"
import { BlockIcon } from "../widgets/BlockPicker.js"
import { LevelBadge } from "../widgets/BlocksWidget.js"

export interface GalleySidebarProps {
  /** The model's name, under which the open sections are remembered. */
  model: string
  /** The record's main fields, with the values and handlers the other views share. */
  form: RecordForm
  /**
   * The main fields by where they are drawn: `beside` is the sidebar's to edit, `column` is already
   * in the main column and is not repeated here.
   */
  fields: { beside: FieldConfig[]; column: FieldConfig[] }
  metaFields: FieldConfig[]
  previewAction?: React.ReactNode
  publishing: Publishing | null
  /** The record may be written, so "Copy from default language" is offered. */
  canCopy: boolean
}

type SidebarTab = "record" | "block"

/**
 * Which tab shows. It follows the inspected block: Block when one becomes inspected, Record when
 * none is. Between those moves the writer's own pick of a tab stands.
 */
function useSidebarTab(inspectedId: string | undefined): [SidebarTab, (tab: SidebarTab) => void] {
  const followed: SidebarTab = inspectedId === undefined ? "record" : "block"
  const [state, setState] = useState({ id: inspectedId, tab: followed })
  if (state.id !== inspectedId) setState({ id: inspectedId, tab: followed })
  const tab = state.id === inspectedId ? state.tab : followed
  return [tab, (next) => { setState({ id: inspectedId, tab: next }) }]
}

/** Galley's sidebar in Gutenberg's layout: the record on one tab, the selected block on the other. */
export function GalleySidebar(props: GalleySidebarProps): React.ReactElement {
  const { inspected, inspect } = useBlockInspector()
  const [tab, setTab] = useSidebarTab(inspected?.id)
  const sections = useOpenSections(props.model)
  return (
    <aside className="flex flex-col gap-3 p-4" aria-label="Record metadata">
      <Tabs
        tabs={{ label: "Sidebar", size: "sm", items: [{ id: "record", label: "Record" }, { id: "block", label: "Block" }] }}
        value={tab}
        onChange={setTab}
      />
      {/* Hidden, not unmounted, so a slug keeps following its title while a block is edited. */}
      <div className={tab === "record" ? undefined : "hidden"}><RecordTab {...props} sections={sections} /></div>
      {tab === "block" && <BlockTab block={inspected} sections={sections} onClose={() => { inspected?.onClose?.(); inspect(null) }} />}
    </aside>
  )
}

function BlockTab({ block, sections, onClose }: { block: InspectedBlock | null; sections: OpenSections; onClose: () => void }): React.ReactElement {
  if (block === null) {
    return <p role="tabpanel" aria-label="Block" className="text-xs text-muted-foreground">Select a block to see its settings.</p>
  }
  return (
    <BlockPanel
      block={block}
      onClose={onClose}
      footer={
        <GalleySection title="Advanced" sections={sections}>
          <p className="text-xs text-muted-foreground">Level {block.depth}{block.path !== undefined && `: ${block.path.join(" / ")}`}</p>
        </GalleySection>
      }
    />
  )
}

/** The inspected block: what it is, a way to let go of it, and its fields. */
function BlockPanel({ block, onClose, footer }: { block: InspectedBlock; onClose: () => void; footer?: React.ReactNode }): React.ReactElement {
  return (
    <div className="flex flex-col gap-3" role="tabpanel" aria-label="Block">
      <div className="mb-3 flex items-center gap-2">
        <BlockIcon name={block.icon} label={block.label} size={16} />
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{block.label}</h3>
        <LevelBadge depth={block.depth} />
        <IconButton label="Close block settings" onClick={onClose}><IconX size={14} /></IconButton>
      </div>
      {block.description !== undefined && <p data-block-description className="-mt-1 mb-4 text-xs leading-relaxed text-muted-foreground">{block.description}</p>}
      {/* A list nested in these fields is drawn outside its widget, so it is told the record field here. */}
      <RecordFieldContext.Provider value={block.source?.field}>{block.fields()}</RecordFieldContext.Provider>
      {footer}
    </div>
  )
}

/** The link the summary shows: edited from its row, unless its input is already in the main column. */
function summaryLink({ beside, column }: GalleySidebarProps["fields"]): { field: FieldConfig; editable: boolean } | undefined {
  const own = linkFieldOf(beside)
  if (own !== undefined) return { field: own, editable: true }
  const shown = linkFieldOf(column)
  return shown === undefined ? undefined : { field: shown, editable: false }
}

function RecordTab(props: GalleySidebarProps & { sections: OpenSections }): React.ReactElement {
  const { form, fields, publishing, canCopy, sections } = props
  const link = summaryLink(fields)
  const rest = fields.beside.filter((f) => f !== link?.field)
  const errored = (list: readonly FieldConfig[]): boolean => list.some((f) => form.fieldErrors?.[f.name] !== undefined)
  return (
    <div className="flex flex-col gap-3">
      <GalleySummary form={form} link={link} publishing={publishing} canCopy={canCopy} />
      {rest.length > 0 && (
        <GalleySection title="Fields" sections={sections} defaultOpen hasError={errored(rest)}>
          <EditFormFieldList {...form} fields={rest} />
        </GalleySection>
      )}
      <PreviewSection {...props} />
      <HistorySection publishing={publishing} sections={sections} />
      {props.metaFields.length > 0 && (
        <GalleySection title="Record info" sections={sections} hasError={errored(props.metaFields)}>
          <EditFormFieldList {...form} fields={props.metaFields} slugFollowSource={false} variant="meta" />
        </GalleySection>
      )}
    </div>
  )
}

function PreviewSection({ previewAction, publishing, sections }: GalleySidebarProps & { sections: OpenSections }): React.ReactElement | null {
  const share = publishing?.share ?? null
  if (previewAction === undefined && share === null) return null
  return (
    <GalleySection title="Preview and sharing" sections={sections}>
      {previewAction}
      {share}
    </GalleySection>
  )
}

function HistorySection({ publishing, sections }: { publishing: Publishing | null; sections: OpenSections }): React.ReactElement | null {
  if (publishing === null || publishing.record.recordId === undefined) return null
  return (
    <GalleySection title="History" sections={sections}>
      <Button variant="ghost" size="sm" aria-label="Version history" onClick={publishing.toHistory}>
        <IconHistory />
        History
      </Button>
    </GalleySection>
  )
}

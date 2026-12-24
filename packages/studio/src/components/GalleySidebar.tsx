import React from "react"
import type { FieldConfig } from "../config.js"
import type { CanvasForm } from "../views/CanvasView.js"
import { useBlockInspector, type InspectedBlock } from "./block-inspector.js"
import { EditFormFieldList } from "./EditFormFieldList.js"
import { BlockPanel, useSidebarTab } from "./EditFormSidebar.js"
import { GalleySection, useOpenSections, type OpenSections } from "./GalleySections.js"
import { GalleySummary, linkFieldOf } from "./GalleySummary.js"
import { IconHistory } from "./icons.js"
import { PublishShare, type Publishing } from "./PublishBar.js"
import { Button, Tabs } from "./ui.js"

export interface GalleySidebarProps {
  /** The model's name, under which the open sections are remembered. */
  model: string
  /** The record's main fields, with the values and handlers the other views share. */
  form: CanvasForm
  /** The main fields the page does not hold. */
  fields: FieldConfig[]
  metaFields: FieldConfig[]
  previewAction?: React.ReactNode
  publishing: Publishing | null
  /** The record may be written, so "Copy from default language" is offered. */
  canCopy: boolean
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

function RecordTab(props: GalleySidebarProps & { sections: OpenSections }): React.ReactElement {
  const { form, fields, publishing, canCopy, sections } = props
  const linkField = linkFieldOf(fields)
  const rest = fields.filter((f) => f !== linkField)
  const errored = (list: readonly FieldConfig[]): boolean => list.some((f) => form.fieldErrors?.[f.name] !== undefined)
  return (
    <div className="flex flex-col gap-3">
      <GalleySummary form={form} linkField={linkField} publishing={publishing} canCopy={canCopy} />
      {rest.length > 0 && (
        <GalleySection title="Summary and fields" sections={sections} hasError={errored(rest)}>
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
  const recordId = publishing?.record.recordId
  if (previewAction === undefined && recordId === undefined) return null
  return (
    <GalleySection title="Preview and sharing" sections={sections}>
      {previewAction}
      {publishing !== null && recordId !== undefined && <PublishShare record={{ ...publishing.record, recordId }} />}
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

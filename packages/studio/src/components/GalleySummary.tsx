import React, { useCallback, useEffect, useRef, useState } from "react"
import { useOutsidePress } from "@supatype/editor"
import type { FieldConfig } from "../config.js"
import { useLocale } from "../hooks/useLocale.js"
import { getLocalizedFieldValue } from "../lib/edit-field-layout.js"
import { cn, formatShortTimestamp } from "../lib/utils.js"
import type { RecordForm } from "./record-form.js"
import { CopyDefaultLocale } from "./CopyDefaultLocale.js"
import { EditFormFieldList } from "./EditFormFieldList.js"
import { LocaleSwitcher } from "./LocaleSwitcher.js"
import { LocaleRows, PanelNote, StatusLine, statusLabels, type Publishing } from "./PublishBar.js"
import { ScheduleControl } from "./ScheduleControl.js"
import { Button, Popover } from "./ui.js"

/**
 * One line of the sidebar's summary: a name and its value, which opens a small popover to change it.
 * The popover's content stays mounted while closed, so a slug keeps following the title.
 */
function SummaryRow({ label, value, hasError = false, children }: {
  label: string
  value: string
  hasError?: boolean
  children: React.ReactNode
}): React.ReactElement {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const close = useCallback(() => { setOpen(false) }, [])
  useOutsidePress(ref, close)
  useEffect(() => { if (hasError) setOpen(true) }, [hasError])
  return (
    <div ref={ref} data-summary-row={label} className="relative flex items-center justify-between gap-3" onKeyDown={(e) => { if (e.key === "Escape") close() }}>
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <Button variant="ghost" size="xs" aria-haspopup="dialog" aria-expanded={open} className="min-w-0" onClick={() => { setOpen(!open) }}>
        <span className="truncate">{value}</span>
      </Button>
      <Popover role="dialog" aria-label={label} className={cn("space-y-2 p-3", !open && "hidden")}>{children}</Popover>
    </div>
  )
}

function StatusRow({ publishing }: { publishing: Publishing }): React.ReactElement {
  const { view, actions } = publishing
  const { panel } = view
  return (
    <SummaryRow label="Status" value={panel.changed ? "Changed" : statusLabels[panel.status].label}>
      <StatusLine panel={panel} />
      {panel.localeRows && <LocaleRows view={view} onPublish={(code) => { actions.publish([code]) }} />}
      <PanelNote view={view} onViewChanges={actions.viewChanges} />
    </SummaryRow>
  )
}

function PublishTimeRow({ publishing: { view, actions } }: { publishing: Publishing }): React.ReactElement {
  const { panel } = view
  const scheduled = panel.status === "scheduled"
  const value = panel.since !== null ? formatShortTimestamp(panel.since.at) : panel.status === "draft" ? "Not yet" : "Not set"
  return (
    <SummaryRow label="Published at" value={value}>
      {scheduled || panel.menu.canPublishAll ? (
        <ScheduleControl
          scheduledFor={scheduled ? (panel.since?.at ?? null) : null}
          busy={view.busy}
          onSchedule={actions.schedule}
          onCancel={actions.cancelSchedule}
        />
      ) : (
        <p className="text-xs text-muted-foreground">Nothing waiting to publish, so there is nothing to schedule.</p>
      )}
    </SummaryRow>
  )
}

/** The field that addresses the record: its slug, else its first URL field. */
export function linkFieldOf(fields: readonly FieldConfig[]): FieldConfig | undefined {
  return fields.find((f) => f.widget === "slug" && f.hidden !== true) ?? fields.find((f) => f.widget === "url" && f.hidden !== true)
}

/** The link a record is addressed by, and whether its row is where it is edited. */
export interface SummaryLink {
  field: FieldConfig
  editable: boolean
}

function LinkRow({ link: { field, editable }, form }: { link: SummaryLink; form: RecordForm }): React.ReactElement {
  const raw = getLocalizedFieldValue(form.values, field, form.currentLocale, form.defaultLocale)
  const text = typeof raw === "string" ? raw : ""
  const value = text === "" ? "Not set" : field.widget === "slug" && !text.startsWith("/") ? `/${text}` : text
  // Its input is in the main column, so a second one here would repeat the field and its id.
  if (!editable) return <ReadOnlyRow label="Link" value={value} />
  return (
    <SummaryRow label="Link" value={value} hasError={form.fieldErrors?.[field.name] !== undefined}>
      <EditFormFieldList {...form} fields={[field]} />
    </SummaryRow>
  )
}

/** A line of the summary that only reports: nothing opens from it. */
function ReadOnlyRow({ label, value }: { label: string; value: string }): React.ReactElement {
  return (
    <div data-summary-row={label} className="flex items-center justify-between gap-3">
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate px-2 text-xs text-foreground">{value}</span>
    </div>
  )
}

function LanguageRow({ form, canCopy }: { form: RecordForm; canCopy: boolean }): React.ReactElement | null {
  const { currentLocale, locales } = useLocale()
  if (locales.length <= 1) return null
  return (
    <SummaryRow label="Language" value={locales.find((l) => l.code === currentLocale)?.label ?? currentLocale}>
      <LocaleSwitcher />
      {canCopy && <CopyDefaultLocale what="this record" target={{ fields: form.fields, data: form.values, onChange: form.onChange }} size="md" />}
    </SummaryRow>
  )
}

/** The rows at the top of the Record tab, always shown. */
export function GalleySummary({ form, link, publishing, canCopy }: {
  form: RecordForm
  link: SummaryLink | undefined
  publishing: Publishing | null
  canCopy: boolean
}): React.ReactElement {
  return (
    <div className="flex flex-col gap-2 border-b border-border pb-3">
      {publishing !== null && <StatusRow publishing={publishing} />}
      {publishing !== null && <PublishTimeRow publishing={publishing} />}
      {link !== undefined && <LinkRow link={link} form={form} />}
      <LanguageRow form={form} canCopy={canCopy} />
    </div>
  )
}

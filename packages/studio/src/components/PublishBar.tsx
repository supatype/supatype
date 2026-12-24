import React, { useEffect, useMemo, useState } from "react"
import { Badge, Button, SavedNotice, type BadgeVariant } from "./ui.js"
import { IconHistory } from "./icons.js"
import { PublishSplitButton } from "./PublishMenu.js"
import { SharePreview } from "./SharePreview.js"
import { useAdminClient } from "../hooks/useAdminClient.js"
import { useLocale, type LocaleState as LocaleContextValue } from "../hooks/useLocale.js"
import { usePublishActions, type PublishActions, type RecordEditor } from "../hooks/usePublishActions.js"
import { formatTimestamp } from "../lib/utils.js"
import { isComposite, keyObject, recordVersionsHref } from "../lib/record-key.js"
import { describePanel, type PanelModel, type RecordStatus } from "../lib/publish-panel.js"
import type { ModelConfig } from "../config.js"
import {
  fetchPublishingState,
  publishableLocales,
  WHOLE_RECORD,
  type LocaleState,
  type RecordState,
  type PublishingState,
} from "../lib/publishing.js"

/** The record a publish panel is about. */
export interface PublishingRecord {
  model: ModelConfig
  /** Undefined while the record is being created: the first save or publish creates it. */
  recordId: string | undefined
  /** What the record is called, for the questions the panel asks about it. */
  title: string
  /** Where this record renders, when the project has said. */
  previewUrl?: string | undefined
}

export interface PublishBarProps {
  record: PublishingRecord
  editor: RecordEditor
  /**
   * Whether this caller sees other people's unpublished work.
   *
   * Passed in rather than read here: the view resolves it once and hands it down. It has to be
   * asked at all because row level security cannot answer it. Studio's data plane goes through the
   * proxy with the service role, which bypasses policies, so the draft-visibility setting that
   * compiles into them binds the API and not this.
   */
  seesDrafts: boolean
  onNavigate: (path: string) => void
}

/** The locales a model publishes under, from the project's locale codes joined with commas. */
function localesFor(model: ModelConfig, codes: string): string[] {
  if (model.versions === null) return [WHOLE_RECORD]
  return publishableLocales(model.versions, codes === "" ? [] : codes.split(","))
}

/** The record's publishing state, re-read whenever the record is saved or acted on. */
function usePublishingState(model: ModelConfig, recordId: string | undefined, codes: string, savedAt: number): PublishingState | null {
  const client = useAdminClient()
  const [state, setState] = useState<PublishingState | null>(null)
  useEffect(() => {
    if (recordId === undefined) return
    let cancelled = false
    void fetchPublishingState(client, model, recordId, localesFor(model, codes)).then((next) => {
      if (!cancelled) setState(next)
    })
    return () => {
      cancelled = true
    }
  }, [client, model, recordId, codes, savedAt])
  return state
}

/** A record's publishing, derived once for whichever controls draw it. */
export interface Publishing {
  view: PanelView
  actions: PanelActions
  record: PublishingRecord
  toHistory: () => void
  /** The controls that hand a draft to someone without an account; null until the record exists. */
  share: React.ReactNode
}

/** The publishing of the record, or null for a model without drafts or a caller who cannot see them. */
export function usePublishing({ record, editor, seesDrafts, onNavigate }: PublishBarProps): Publishing | null {
  const locale = useLocale()
  const codes = locale.locales.map((l) => l.code).join(",")
  const { model, recordId } = record
  const offered = model.versions?.drafts === true && seesDrafts
  const state = usePublishingState(model, offered ? recordId : undefined, codes, editor.savedAt)
  const actions = usePublishActions({ model, recordId, state }, editor)
  if (!offered) return null
  const view: PanelView = {
    ...panelOf({ title: record.title, creating: recordId === undefined, dirty: editor.dirty, savedDraft: editor.draftSaved === true, state, locale }, localesFor(model, codes)),
    busy: actions.busy || editor.saving,
    saving: editor.saving,
    savedAt: editor.savedNoticeAt ?? null,
    error: actions.error,
  }
  const toHistory = (): void => {
    if (recordId !== undefined) onNavigate(recordVersionsHref(model, recordId))
  }
  const share = recordId === undefined ? null : <PublishShare record={{ ...record, recordId }} />
  return { view, actions: { ...actions, saveDraft: editor.onSave, viewChanges: toHistory }, record, toHistory, share }
}

/**
 * The record's publishing: its status at the top of the sidebar, Save draft beside Publish, and the
 * rarer acts (schedule, discard, unpublish) in the menu on the Publish button.
 *
 * A record has one state per locale underneath, because publishing merges a locale's keys into the
 * live row. One status badge stands for them all; language rows appear only when the languages
 * differ, which is the only time the badge cannot say it alone.
 */
export function PublishBar(props: PublishBarProps): React.ReactElement | null {
  const publishing = usePublishing(props)
  if (publishing === null) return null
  const { view, actions, record, toHistory } = publishing
  const { recordId } = record
  return (
    <>
      <PublishPanel view={view} actions={actions} />
      {recordId !== undefined && <PublishLinks record={{ ...record, recordId }} onHistory={toHistory} />}
    </>
  )
}

interface PanelSource {
  title: string
  creating: boolean
  dirty: boolean
  savedDraft: boolean
  state: PublishingState | null
  /** The project's languages, and the one the editor is showing. */
  locale: Pick<LocaleContextValue, "locales" | "currentLocale">
}

/**
 * The panel and its language rows, from the record and the language the editor is showing: on a
 * localized model the main button publishes that one language and names it. A language the record
 * does not publish under is not passed on, so the main button publishes every language instead.
 */
function panelOf({ title, creating, dirty, savedDraft, state, locale }: PanelSource, locales: string[]): Pick<PanelView, "panel" | "title" | "locales"> {
  const labelOf = (code: string): string => locale.locales.find((l) => l.code === code)?.label ?? code
  const current = locale.currentLocale
  const editing = locales.includes(current) ? { code: current, label: labelOf(current) } : null
  const labels = Object.fromEntries(locales.map((code) => [code, labelOf(code)]))
  return {
    panel: describePanel({ locales, state, dirty, savedDraft, creating, editing, labels }),
    title,
    locales: locales.map((code) => ({ code, label: labelOf(code), state: state?.locales[code] ?? "absent" })),
  }
}

/** What the panel shows, already derived. */
export interface PanelView {
  panel: PanelModel
  title: string
  locales: Array<{ code: string; label: string; state: LocaleState }>
  /** Something is being written: every control waits. */
  busy: boolean
  /** The form itself is saving, which Save draft says. */
  saving: boolean
  /** When the last save landed, for the "Saved" notice beside Save draft. */
  savedAt?: number | null
  error: string | null
}

/** What the panel can do, with the plumbing bound. */
export interface PanelActions extends Omit<PublishActions, "busy" | "error"> {
  saveDraft: () => void
  viewChanges: () => void
}

/**
 * The panel, from state handed in.
 *
 * Split from `PublishBar` so what is on screen is a function of its props: the suites render it
 * in every state without a server behind it.
 */
export function PublishPanel({ view, actions }: { view: PanelView; actions: PanelActions }): React.ReactElement {
  const { panel } = view
  return (
    <section className="st-edit-sidebar-section" aria-label="Publishing">
      <StatusLine panel={panel} />
      {panel.localeRows && <LocaleRows view={view} onPublish={(code) => { actions.publish([code]) }} />}
      {/* Wraps rather than clips: in the 280px sidebar Publish takes its own row under Save draft, and
          on a wider layout the two sit side by side. */}
      <div className="flex flex-wrap items-stretch gap-2">
        <Button size="sm" className="grow justify-center" disabled={view.busy} onClick={actions.saveDraft}>
          {view.saving ? "Saving..." : "Save draft"}
        </Button>
        <PublishSplitButton panel={panel} title={view.title} busy={view.busy} actions={actions} />
      </div>
      <SavedNotice at={view.savedAt ?? null} />
      {view.error !== null && <div className="text-xs text-destructive-text" role="alert">{view.error}</div>}
      <PanelNote view={view} onViewChanges={actions.viewChanges} />
    </section>
  )
}

/** The line under the controls, with the way to compare a waiting edit when there is one. */
export function PanelNote({ view, onViewChanges }: { view: PanelView; onViewChanges: () => void }): React.ReactElement | null {
  const { panel } = view
  if (panel.note === null) return null
  return (
    <p className="text-xs text-muted-foreground">
      {panel.note}
      {panel.viewChanges && (
        <Button variant="ghost" size="xs" className="ml-1 inline-flex" onClick={onViewChanges}>
          View changes
        </Button>
      )}
    </p>
  )
}

/** The status badge at the top of the panel, one per record. */
export const statusLabels: Record<RecordStatus, { label: string; variant: BadgeVariant }> = {
  draft: { label: "Draft", variant: "indigo" },
  published: { label: "Published", variant: "green" },
  scheduled: { label: "Scheduled", variant: "blue" },
  partial: { label: "Partly published", variant: "yellow" },
}

/** "Status [Published] [Changed]", and when it went or goes live. */
export function StatusLine({ panel }: { panel: PanelModel }): React.ReactElement {
  const status = statusLabels[panel.status]
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        <span className="st-edit-sidebar-title">Status</span>
        <Badge variant={status.variant}>{status.label}</Badge>
        {panel.changed && (
          <Badge variant="yellow" title="Edited since it was published">
            Changed
          </Badge>
        )}
      </div>
      {panel.since !== null && (
        <div className="text-xs text-muted-foreground">
          {panel.since.label} {formatTimestamp(panel.since.at)}
        </div>
      )}
    </div>
  )
}

/** One row per language, shown only when the languages are in different states. */
export function LocaleRows({ view, onPublish }: { view: PanelView; onPublish: (code: string) => void }): React.ReactElement {
  return (
    <div className="space-y-0.5">
      {view.locales.map(({ code, label, state }) => (
        <div key={code} className="flex items-center gap-1.5 py-0.5">
          <span className="text-xs w-16 truncate" title={label}>{label}</span>
          <Badge variant={stateLabels[state].variant} title={stateLabels[state].title}>
            {stateLabels[state].short}
          </Badge>
          <span className="flex-1" />
          {view.panel.rowPublish.includes(code) && (
            <Button size="xs" variant="ghost" disabled={view.busy} onClick={() => { onPublish(code) }}>
              {`Publish in ${label}`}
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}

/** Version history and the share link, below the publishing controls. */
function PublishLinks({
  record,
  onHistory,
}: {
  record: PublishingRecord & { recordId: string }
  onHistory: () => void
}): React.ReactElement {
  return (
    <div className="st-edit-sidebar-section">
      <Button variant="ghost" size="sm" aria-label="Version history" onClick={onHistory}>
        <IconHistory />
        History
      </Button>
      <PublishShare record={record} />
    </div>
  )
}

/** The share link for a draft of the record, when its id can name one. */
export function PublishShare({ record }: { record: PublishingRecord & { recordId: string } }): React.ReactElement | null {
  const recordKey = useMemo(() => keyObject(record.model, record.recordId) ?? undefined, [record.model, record.recordId])
  // An id that does not fit a composite key names no record a link could cover, and a link by part of a key would cover another.
  if (isComposite(record.model) && recordKey === undefined) return null
  return (
    <SharePreview
      modelName={record.model.name}
      modelTable={record.model.tableName}
      recordId={record.recordId}
      recordKey={recordKey}
      previewUrl={record.previewUrl}
    />
  )
}

/**
 * The one vocabulary for a record's or a locale's state, shared by the list, the panel's language
 * rows and the panel's own badge.
 *
 * "Draft" means never published and nothing else; a published record with an edit waiting is
 * "Changed". The list used "Draft" for the second once, so a post the public was reading was
 * labelled like one nobody had seen.
 */
export const stateLabels: Record<
  RecordState,
  { short: string; long: string; variant: BadgeVariant; title: string }
> = {
  live: { short: "Published", long: "Published", variant: "green", title: "Published and visible to readers" },
  pending: { short: "Changed", long: "Changed", variant: "yellow", title: "Published, with a newer edit not yet live" },
  partial: {
    short: "Partly",
    long: "Partly published",
    variant: "yellow",
    title: "Live in some languages and never published in others",
  },
  scheduled: { short: "Scheduled", long: "Scheduled", variant: "blue", title: "Waiting for its scheduled time" },
  absent: { short: "Draft", long: "Draft", variant: "indigo", title: "Not published" },
}

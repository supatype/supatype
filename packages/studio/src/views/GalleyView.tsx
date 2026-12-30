import React, { useState } from "react"
import type { FieldConfig } from "../config.js"
import { EditFormFieldList } from "../components/EditFormFieldList.js"
import { ErrorBanner } from "../components/ErrorBanner.js"
import { GalleyActions, type RecordActions } from "../components/GalleyActions.js"
import { GalleyRecordSwitcher, type RecordSwitch } from "../components/GalleyRecordSwitcher.js"
import { GalleySidebar } from "../components/GalleySidebar.js"
import type { RecordForm } from "../components/record-form.js"
import { usePublishing, type PublishingInput, type Publishing } from "../components/PublishBar.js"
import { useBlockInspector } from "../components/block-inspector.js"
import { IconChevronRight, IconLayout, IconPlus } from "../components/icons.js"
import { FullAccessBadge } from "../components/ElevatedModeBanner.js"
import { AskAssistantButton, type GalleyEditing } from "../components/AskAssistantButton.js"
import { SupatypeIcon } from "../components/SupatypeLogo.js"
import { useImmersiveMenu } from "../hooks/useImmersive.js"
import { useIsWithin } from "../hooks/usePlaces.js"
import { Badge, IconButton, Input, TextLink } from "../components/ui.js"
import { getLocalizedFieldPlaceholder, getLocalizedFieldValue } from "../lib/edit-field-layout.js"
import { splitGalleyFields, type GalleyFields } from "../lib/galley-fields.js"
import type { GalleySubject } from "../lib/galley-subject.js"
import type { EditSurface } from "../hooks/useEditViewMode.js"
import { setLocalizedFieldValue } from "../lib/localized-field.js"
import { cn } from "../lib/utils.js"
import { FieldError } from "../widgets/field-parts.js"
import { DocumentInserterContext, useDocumentInserterHost, type DocumentInserter } from "../widgets/document-inserter.js"
import { GalleyPage } from "./GalleyPage.js"

/** What the top bar holds beside the back link and the view switch. */
export interface GalleyBar {
  /** The Page / Blocks / Form switch, built by the edit view that owns the choice; null where there is none. */
  views: React.ReactNode
  /** Saves the record; absent for a reader, so no Save is offered. */
  onSave?: (() => void) | undefined
  saving: boolean
  savedAt: number | null
  /** The auto save switch, beside Save; absent where nothing can save by itself. */
  autoSave?: React.ReactNode
  /** "Publish changes", from a view that works on the project's content; absent where there is none. */
  publishChanges?: React.ReactNode
}

/**
 * What the main column shows: the site's own page, the record's blocks and rich text as a document,
 * or every main field as a form. The names are the ones `useEditSurface` answers.
 */
export type GalleySurface =
  | { kind: "page"; previewUrl: string }
  | { kind: Exclude<EditSurface, "page"> }

/** What the sidebar and the top bar's menu take from the record. */
export interface GalleyRecordExtras extends RecordActions {
  /** Opens the preview slide-over. */
  previewAction?: React.ReactNode
  metaFields: FieldConfig[]
}

export interface GalleyViewProps {
  subject: GalleySubject
  /** The form Galley edits: all the main fields, with the values and handlers the other views share. */
  form: RecordForm
  bar: GalleyBar
  /** Banners that describe the record (a hook note, a refused save), shown above the title. */
  notices?: React.ReactNode
  sidebar: GalleyRecordExtras
  /** The record's publishing; null for a model without drafts, which draws no publishing controls. */
  publishing: Publishing | null
  surface: GalleySurface
  /** The saved record open here, which the title pill switches from; absent for a new record or a global. */
  records?: RecordSwitch | undefined
  /** What is open and whether it holds unsaved edits, as the host's assistant is told. */
  editing: GalleyEditing
}

/** Galley over a project: publishing is read from and written to it. */
export function StudioGalleyView({ publishing, ...view }: Omit<GalleyViewProps, "publishing"> & { publishing: PublishingInput }): React.ReactElement {
  return <GalleyView {...view} publishing={usePublishing(publishing)} />
}

/**
 * The full-screen editing view of every record and global: a slim top bar, the record's own page,
 * document or form in the main column, and the record sidebar. Layout only: the edit view owns the
 * state, so save, drafts, publishing, locale and errors behave the same on every surface.
 */
export function GalleyView({ subject, form, bar, notices, sidebar, publishing, surface, records, editing }: GalleyViewProps): React.ReactElement {
  const split = splitGalleyFields(subject.titleColumn, form.fields)
  const [sidebarShown, setSidebarShown] = useState(fitsDockedSidebar)
  const inserter = useDocumentInserterHost()
  const canWrite = bar.onSave !== undefined
  return (
    <DocumentInserterContext.Provider value={inserter}>
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        {/* The page draws its own plus between its blocks, and the form's lists have their own: this one adds to the document. */}
        <GalleyTopBar page={{ subject, title: titleOf(split.title, form), adds: canWrite && surface.kind === "blocks", records, editing }} bar={bar} publishing={publishing} actions={sidebar} inserter={inserter} panel={{ shown: sidebarShown, toggle: () => { setSidebarShown(!sidebarShown) } }} />
        <div className="relative flex min-h-0 flex-1">
          <GalleyMain subject={subject} edit={{ form, fields: split, onSave: bar.onSave }} surface={surface}>
            <PublishError publishing={publishing} />{notices}
          </GalleyMain>
          <GalleyDock shown={sidebarShown}>
            <GalleySidebar
              model={subject.name}
              form={form}
              fields={placedFields(split, form.fields, surface.kind)}
              metaFields={sidebar.metaFields}
              previewAction={surface.kind === "page" ? undefined : sidebar.previewAction}
              publishing={publishing}
              canCopy={canWrite}
            />
          </GalleyDock>
        </div>
      </div>
    </DocumentInserterContext.Provider>
  )
}

interface GalleyMainProps {
  subject: GalleySubject
  edit: Omit<GalleyDocumentProps, "children">
  surface: GalleySurface
  /** What is said above any surface: a refused publish and the record's notices. */
  children: React.ReactNode
}

/** The main column: what the surface shows, with the writer's path along the foot. */
function GalleyMain(props: GalleyMainProps): React.ReactElement {
  return (
    <div data-galley-document className="relative flex min-w-0 flex-1 flex-col overflow-y-auto">
      <GalleyColumn {...props} />
      <GalleyPath label={props.subject.label} />
    </div>
  )
}

function GalleyColumn({ subject, edit, surface, children }: GalleyMainProps): React.ReactElement {
  if (surface.kind === "page") {
    return (
      <>
        {children}
        <GalleyPage previewUrl={surface.previewUrl} model={subject} canWrite={edit.onSave !== undefined} form={edit.form} />
      </>
    )
  }
  if (surface.kind === "blocks") return <GalleyDocument {...edit}>{children}</GalleyDocument>
  return (
    <GalleyForm onSave={edit.onSave}>
      {children}
      <EditFormFieldList {...edit.form} />
    </GalleyForm>
  )
}

/**
 * The sidebar's column, or below `lg` its sheet over the page. Closing it hides it and keeps it
 * mounted, so a slug or derived field in it goes on following what is typed on the page.
 */
function GalleyDock({ shown, children }: { shown: boolean; children: React.ReactNode }): React.ReactElement {
  return (
    <div data-galley-sidebar className={cn("absolute inset-0 z-30 overflow-y-auto border-l border-border bg-card lg:relative lg:inset-auto lg:z-auto lg:w-80 lg:shrink-0", !shown && "hidden")}>
      {children}
    </div>
  )
}

/** A publishing act that was refused, said above the page so it shows with the sidebar closed. */
export function PublishError({ publishing }: { publishing: Publishing | null }): React.ReactElement | null {
  const message = publishing?.view.error ?? null
  return message === null ? null : <ErrorBanner message={message} />
}

/** Below Tailwind's `lg` the sidebar lies over the page, so there it starts closed. */
function fitsDockedSidebar(): boolean {
  return typeof window.matchMedia !== "function" || !window.matchMedia("(max-width: 1023px)").matches
}

/**
 * Which main fields the sidebar edits and which the main column already holds. The form holds them
 * all. The document draws the title as its heading; the site's page may not mark it for typing, so
 * in Page mode the title is in the sidebar too.
 */
function placedFields({ title, record, document }: GalleyFields, all: FieldConfig[], kind: GalleySurface["kind"]): { beside: FieldConfig[]; column: FieldConfig[] } {
  if (kind === "form") return { beside: [], column: all }
  return { beside: kind === "page" && title !== undefined ? [title, ...record] : record, column: document }
}

/** The record's title in the editing language, or an empty string. */
function titleOf(field: FieldConfig | undefined, form: RecordForm): string {
  if (field === undefined) return ""
  const value = getLocalizedFieldValue(form.values, field, form.currentLocale, form.defaultLocale)
  return typeof value === "string" ? value : ""
}

interface GalleyTopBarProps {
  /** What is being edited, its title, whether the "+" adds a block here, and the records to switch to. */
  page: { subject: GalleySubject; title: string; adds: boolean; records: RecordSwitch | undefined; editing: GalleyEditing }
  bar: GalleyBar
  publishing: Publishing | null
  actions: RecordActions
  inserter: DocumentInserter
  /** The record sidebar's visibility and how to flip it. */
  panel: { shown: boolean; toggle: () => void }
}

/**
 * The slim bar over the page: back and the "+" that adds a block where the writer is, the record's
 * name in a quiet pill at the centre, and on the right the status, save, publishing, the record's
 * menu and the button that hides the sidebar. Undo and redo are not here: the form keeps no record-level history.
 */
function GalleyTopBar({ page, bar, publishing, actions, inserter, panel }: GalleyTopBarProps): React.ReactElement {
  const { subject, title, adds, records, editing } = page
  return (
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-background px-2 py-2 lg:grid lg:grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] lg:gap-4 lg:whitespace-nowrap lg:px-4">
      <div className="flex min-w-0 items-center gap-1 md:gap-3">
        <MenuButton />
        {subject.list !== undefined && <BackLink list={subject.list} />}
        {adds && (
          <IconButton label="Add block" variant="primary" onMouseDown={(e) => { e.preventDefault() }} onClick={() => { inserter.open() }}><IconPlus size={14} /></IconButton>
        )}
        <div className="min-w-0">{bar.views}</div>
      </div>
      <TitlePill subject={subject} title={title} records={records} />
      <div className="ml-auto flex flex-wrap items-center justify-end gap-1 md:gap-2 lg:flex-nowrap">
        <FullAccessBadge />
        <AskAssistantButton open={{ subject, title, editing }} />
        {bar.publishChanges}
        <GalleyActions bar={bar} publishing={publishing} actions={actions} />
        <IconButton label={panel.shown ? "Hide sidebar" : "Show sidebar"} aria-pressed={panel.shown} onClick={panel.toggle}><IconLayout size={14} /></IconButton>
      </div>
    </header>
  )
}

function BackLink({ list }: { list: NonNullable<GalleySubject["list"]> }): React.ReactElement {
  return (
    <TextLink to={list.to} tone="muted" className="shrink-0 text-sm">
      <span className="rotate-180"><IconChevronRight /></span>
      <span className="max-sm:sr-only">{list.label}</span>
    </TextLink>
  )
}

/**
 * The record's name in a quiet pill; a global, which has no title column, shows its label alone. On
 * a saved record the pill opens the model's other records to switch to.
 */
function TitlePill({ subject, title, records }: { subject: GalleySubject; title: string; records: RecordSwitch | undefined }): React.ReactElement {
  const name = (
    <>
      {subject.label}
      {subject.titleColumn !== undefined && <> <span className="text-foreground">{title === "" ? "Untitled" : title}</span></>}
    </>
  )
  if (records !== undefined) return <GalleyRecordSwitcher switcher={records}>{name}</GalleyRecordSwitcher>
  return (
    <Badge variant="outline" data-galley-title className="hidden min-w-0 max-w-sm px-3 py-1 text-xs font-normal text-muted-foreground lg:inline-flex">
      <span className="truncate">{name}</span>
    </Badge>
  )
}

/** The Supatype mark at the bar's left edge, which slides Studio's main menu in over the page, as Gutenberg's W button does. */
function MenuButton(): React.ReactElement | null {
  const { open, setOpen } = useImmersiveMenu()
  // Inside a host's page the menus were never hidden.
  if (useIsWithin()) return null
  return (
    <IconButton label="Open Studio menu" aria-expanded={open} onClick={() => { setOpen(!open) }}>
      <SupatypeIcon size={18} />
    </IconButton>
  )
}

/** Where the writer is: the page and the path to the selected block, along the foot of the document. */
function GalleyPath({ label }: { label: string }): React.ReactElement {
  const { inspected } = useBlockInspector()
  const names = [label, ...(inspected?.path ?? [])]
  return (
    <nav data-galley-path aria-label="Where you are" className="sticky bottom-0 mt-auto border-t border-border bg-background px-6 py-2 text-xs text-muted-foreground">
      {names.join(" / ")}
    </nav>
  )
}

interface GalleyDocumentProps {
  form: RecordForm
  fields: GalleyFields
  onSave: (() => void) | undefined
  children: React.ReactNode
}

/** The centred column of the document and the form, whose submit saves. */
function GalleyForm({ onSave, children }: { onSave: (() => void) | undefined; children: React.ReactNode }): React.ReactElement {
  return (
    <form
      className="mx-auto w-full max-w-3xl px-6 pb-32 pt-16"
      onSubmit={(e) => {
        e.preventDefault()
        onSave?.()
      }}
    >
      {children}
    </form>
  )
}

/** The page: notices, then the title as a heading, then each blocks and rich text field in schema order. */
function GalleyDocument({ form, fields, onSave, children }: GalleyDocumentProps): React.ReactElement {
  return (
    <GalleyForm onSave={onSave}>
      {children}
      {fields.title !== undefined && <GalleyTitle field={fields.title} form={form} />}
      <div className="mt-10">
        {fields.document.map((field, i) => <DocumentField key={field.name} field={field} form={form} first={i === 0} />)}
      </div>
    </GalleyForm>
  )
}

/**
 * One field of the page. The first has no label at all; a later one is set off by a quiet divider
 * carrying its name in small muted text, so the page reads as one document, not as a form.
 */
function DocumentField({ field, form, first }: { field: FieldConfig; form: RecordForm; first: boolean }): React.ReactElement {
  return (
    <section data-document-field={field.name} className={first ? undefined : "mt-16"}>
      {!first && (
        <div className="mb-6 flex items-center gap-3 text-xs text-muted-foreground" aria-hidden="true">
          <span className="shrink-0">{field.label}</span>
          <span className="h-px flex-1 bg-border" />
        </div>
      )}
      <EditFormFieldList {...form} fields={[field]} variant="document" />
    </section>
  )
}

/** The record's title as a large borderless heading input. */
function GalleyTitle({ field, form }: { field: FieldConfig; form: RecordForm }): React.ReactElement {
  const { values, currentLocale, defaultLocale } = form
  const value = getLocalizedFieldValue(values, field, currentLocale, defaultLocale)
  const placeholder = getLocalizedFieldPlaceholder(values, field, currentLocale, defaultLocale)
  const error = form.fieldErrors?.[field.name]
  const readOnly = field.readOnly === true || (form.keyEditable !== true && form.keyColumns.includes(field.name))
  return (
    <div>
      <Input
        id={`field-${field.name}`}
        aria-label={field.label}
        value={typeof value === "string" ? value : ""}
        readOnly={readOnly}
        placeholder={placeholder ?? "Add title"}
        className="border-transparent bg-transparent px-3 py-2 text-5xl font-bold leading-[1.25] tracking-tight placeholder:text-muted-foreground/50 focus:border-transparent focus:ring-0"
        onChange={(e) => {
          form.onChange(field.name, setLocalizedFieldValue(values[field.name], field.localized, currentLocale, e.target.value || null))
        }}
      />
      {error !== undefined && <FieldError id={`field-${field.name}-error`}>{error}</FieldError>}
    </div>
  )
}

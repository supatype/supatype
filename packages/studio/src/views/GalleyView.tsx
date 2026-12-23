import React from "react"
import type { FieldConfig, ModelConfig } from "../config.js"
import { EditFormFieldList } from "../components/EditFormFieldList.js"
import { EditFormSidebar, type EditFormSidebarProps } from "../components/EditFormSidebar.js"
import { IconChevronRight } from "../components/icons.js"
import { LocaleSwitcher } from "../components/LocaleSwitcher.js"
import { Button, Input, SavedNotice, TextLink } from "../components/ui.js"
import { getLocalizedFieldPlaceholder, getLocalizedFieldValue } from "../lib/edit-field-layout.js"
import { splitGalleyFields } from "../lib/galley-fields.js"
import { setLocalizedFieldValue } from "../lib/localized-field.js"
import { FieldError } from "../widgets/field-parts.js"
import type { CanvasForm } from "./CanvasView.js"

/** What the top bar holds beside the back link and the view switch. */
export interface GalleyBar {
  /** The Galley / Form / Canvas switch, built by the edit view that owns the mode. */
  views: React.ReactNode
  /** Saves the record; absent for a reader, so no Save is offered. */
  onSave?: (() => void) | undefined
  saving: boolean
  savedAt: number | null
  /** Where Save is named "Save draft" because the sidebar's publishing panel sits beside it. */
  drafts: boolean
}

export interface GalleyViewProps {
  model: ModelConfig
  /** The form Galley edits: all the main fields, with the values and handlers the other views share. */
  form: CanvasForm
  bar: GalleyBar
  /** Banners that describe the record (a hook note, a refused save), shown above the title. */
  notices?: React.ReactNode
  /** The record sidebar's props. Its `recordFields` are made here, and its own Save is left to the top bar. */
  sidebar: Omit<EditFormSidebarProps, "recordFields">
}

/**
 * The full-screen editing view: a slim top bar, the record as a document (its title and its blocks
 * and rich text) in a centred column, and the record sidebar. Layout only: the edit view owns the
 * state, so save, drafts, publishing, locale and errors behave as they do in the form.
 */
export function GalleyView({ model, form, bar, notices, sidebar }: GalleyViewProps): React.ReactElement {
  const split = splitGalleyFields(model, form.fields)
  const recordFields = split.record.length > 0 ? (
    <div className="st-edit-sidebar-section">
      <EditFormFieldList {...form} fields={split.record} />
    </div>
  ) : undefined
  return (
    <div className="flex min-h-full flex-col bg-background">
      <GalleyTopBar model={model} bar={bar} hasPublishing={sidebar.publishing !== undefined} />
      <div className="grid flex-1 grid-cols-1 items-start lg:grid-cols-[minmax(0,1fr)_20rem]">
        <GalleyDocument form={form} fields={split} onSave={bar.onSave}>{notices}</GalleyDocument>
        <div className="p-4 lg:sticky lg:top-14">
          <EditFormSidebar {...sidebar} recordFields={recordFields} />
        </div>
      </div>
    </div>
  )
}

function GalleyTopBar({ model, bar, hasPublishing }: { model: ModelConfig; bar: GalleyBar; hasPublishing: boolean }): React.ReactElement {
  return (
    <header className="sticky top-0 z-10 flex items-center gap-4 border-b border-border bg-background px-4 py-2">
      <TextLink to={`/models/${model.name}`} tone="muted" className="shrink-0 text-sm">
        <span className="rotate-180"><IconChevronRight /></span>
        {model.labelPlural}
      </TextLink>
      <div className="min-w-0 flex-1">{bar.views}</div>
      <LocaleSwitcher />
      {bar.onSave !== undefined && (
        <>
          {!hasPublishing && <SavedNotice at={bar.savedAt} />}
          <Button variant="primary" size="sm" disabled={bar.saving} onClick={bar.onSave}>
            {bar.saving ? "Saving..." : bar.drafts ? "Save draft" : "Save"}
          </Button>
        </>
      )}
    </header>
  )
}

interface GalleyDocumentProps {
  form: CanvasForm
  fields: ReturnType<typeof splitGalleyFields>
  onSave: (() => void) | undefined
  children: React.ReactNode
}

/** The page: notices, then the title as a heading, then each blocks and rich text field in schema order. */
function GalleyDocument({ form, fields, onSave, children }: GalleyDocumentProps): React.ReactElement {
  return (
    <form
      className="mx-auto w-full max-w-3xl px-6 pb-32 pt-16"
      onSubmit={(e) => {
        e.preventDefault()
        onSave?.()
      }}
    >
      {children}
      {fields.title !== undefined && <GalleyTitle field={fields.title} form={form} />}
      <div className="mt-10">
        {fields.document.map((field, i) => <DocumentField key={field.name} field={field} form={form} first={i === 0} />)}
      </div>
    </form>
  )
}

/**
 * One field of the page. The first has no label at all; a later one is set off by a quiet divider
 * carrying its name in small muted text, so the page reads as one document, not as a form.
 */
function DocumentField({ field, form, first }: { field: FieldConfig; form: CanvasForm; first: boolean }): React.ReactElement {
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
function GalleyTitle({ field, form }: { field: FieldConfig; form: CanvasForm }): React.ReactElement {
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
        className="border-transparent bg-transparent px-0 py-2 text-5xl font-bold leading-[1.1] tracking-tight placeholder:text-muted-foreground/50 focus:border-transparent focus:ring-0"
        onChange={(e) => {
          form.onChange(field.name, setLocalizedFieldValue(values[field.name], field.localized, currentLocale, e.target.value || null))
        }}
      />
      {error !== undefined && <FieldError id={`field-${field.name}-error`}>{error}</FieldError>}
    </div>
  )
}
